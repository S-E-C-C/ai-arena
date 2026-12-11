/* global THREE */
/*
 * 浮空倫敦 — 卡通風格四季場景
 * 以類別拆開：DayNightCycle、SeasonCycle、CameraRig、WeatherSystem、
 * LightBank、Island、BigBen、LondonEye、TowerBridge、SkyDressing、Ambience。
 * 經典 script（非 ES module）才能在 file:// 直接開啟，同時從 CDN 載入 Three r160。
 */
(function () {
  'use strict';

  var PI = Math.PI;
  var TAU = PI * 2;
  var UP = new THREE.Vector3(0, 1, 0);
  var DAY_SECONDS = 15;
  var SEASON_HOLD = 14;
  var SEASON_FADE = 4;
  var LEAF_MAX = 380;
  var SNOW_MAX = 640;
  var PHI_MIN = 0.62;
  var PHI_MAX = 1.42;
  var LIGHTS_ON = 0.43;
  var LIGHTS_OFF = 0.90;

  var SEASONS = [
    {
      id: 'spring', label: '春', tag: '霧',
      grass: 0x7ed06a, rock: 0x8d7564, dirt: 0xb08968, leaf: 0x8ed15a, pine: 0x2f8f45,
      fog: 0.011, sun: 1.22, sunColor: 0xfff0d2, ambient: 0xc9d7e4, ambientI: 0.58,
      hemiSky: 0xd5e8f8, hemiGround: 0x6f9460, hemiI: 0.46,
      waterD: 0x1d6e97, waterS: 0x9adff0, mist: 1, leaves: 0, snow: 0, flower: 1,
      wind: 0.05, bird: 0.72,
      blurb: '春季：濕潤晨霧貼著河面，光線柔、對比低，小島像泡在水氣裡。'
    },
    {
      id: 'summer', label: '夏', tag: '',
      grass: 0x37c43a, rock: 0xa88862, dirt: 0xc49a62, leaf: 0x2fa332, pine: 0x1f8a32,
      fog: 0.0055, sun: 1.72, sunColor: 0xfff6d8, ambient: 0xfff1d4, ambientI: 0.46,
      hemiSky: 0xcfe8ff, hemiGround: 0x5f9a3a, hemiI: 0.40,
      waterD: 0x1478b0, waterS: 0x7fe0f2, mist: 0, leaves: 0, snow: 0, flower: 0.28,
      wind: 0.02, bird: 1,
      blurb: '夏季：晴烈高照，草地與天空飽和，霧氣退到幾乎看不見。'
    },
    {
      id: 'autumn', label: '秋', tag: '楓',
      grass: 0xc6a24a, rock: 0x8a6848, dirt: 0xa67c48, leaf: 0xe07a28, pine: 0x3d7a38,
      fog: 0.010, sun: 1.32, sunColor: 0xffc890, ambient: 0xf0d2b4, ambientI: 0.50,
      hemiSky: 0xf0d0b8, hemiGround: 0xa06a30, hemiI: 0.42,
      waterD: 0x2a6480, waterS: 0xd7b07a, mist: 0.04, leaves: 1, snow: 0, flower: 0,
      wind: 0.075, bird: 0.12,
      blurb: '秋季：楓葉帶著自旋與左右擺動落下，天色偏琥珀。'
    },
    {
      id: 'winter', label: '冬', tag: '雪',
      grass: 0xe7eef3, rock: 0xc5d0d8, dirt: 0xd5dde3, leaf: 0xdfe6e2, pine: 0x8aa898,
      fog: 0.016, sun: 0.92, sunColor: 0xe7f1ff, ambient: 0xd5e2f2, ambientI: 0.56,
      hemiSky: 0xd7e4f4, hemiGround: 0xb7c6d4, hemiI: 0.48,
      waterD: 0x8eafc4, waterS: 0xe7f4fa, mist: 0.1, leaves: 0, snow: 1, flower: 0,
      wind: 0.06, bird: 0,
      blurb: '冬季：冷色雪花持續飄落，島頂與屋頂覆上薄雪。'
    }
  ];

  var PHASES = [
    { id: 'day', label: '晝', t: 0.18 },
    { id: 'dusk', label: '昏', t: 0.44 },
    { id: 'night', label: '夜', t: 0.70 },
    { id: 'dawn', label: '曉', t: 0.96 }
  ];

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function smooth(t) { return t * t * (3 - 2 * t); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function expEase(dt, rate) { return 1 - Math.exp(-rate * dt); }

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function assert(cond, msg) {
    if (!cond) throw new Error(msg);
  }

  /**
   * 相機球面偏移。唯一一處把 theta/phi 換成位移。
   * theta = 0、phi = π/2 → (0, 0, +radius)，相機在 +Z 看向原點。
   * theta 減少時 x 變負：從 +Z 望向原點，-X 在畫面左側，對應往右拖曳。
   * phi 較小則 y 較高（更俯視）。
   */
  function cameraOffset(theta, phi, radius, out) {
    var sp = Math.sin(phi);
    out.set(
      radius * sp * Math.sin(theta),
      radius * Math.cos(phi),
      radius * sp * Math.cos(theta)
    );
    return out;
  }

  /** 海鷗鼻尖沿本地 +X。rotation.y = θ 時 +X 映到 (cos θ, 0, -sin θ)。 */
  function gullYaw(a) {
    return Math.atan2(-Math.cos(a), -Math.sin(a));
  }

  function selfTestFrames() {
    var o = new THREE.Vector3();
    cameraOffset(0, PI / 2, 10, o);
    assert(Math.abs(o.x) < 1e-6 && Math.abs(o.y) < 1e-6 && Math.abs(o.z - 10) < 1e-6, 'theta0 camera');
    cameraOffset(-PI / 2, PI / 2, 10, o);
    assert(Math.abs(o.x + 10) < 1e-6 && Math.abs(o.z) < 1e-6 && o.y >= -1e-6, 'drag right → camera -X');
    var high = new THREE.Vector3();
    var low = new THREE.Vector3();
    cameraOffset(0, 0.5, 10, high);
    cameraOffset(0, 1.2, 10, low);
    assert(high.y > low.y, 'smaller phi is higher');
    var y0 = gullYaw(0);
    assert(Math.abs(Math.cos(y0)) < 1e-6 && Math.abs(-Math.sin(y0) - 1) < 1e-6, 'gull a=0 faces +Z');
    var y1 = gullYaw(PI / 2);
    assert(Math.abs(Math.cos(y1) + 1) < 1e-6 && Math.abs(Math.sin(y1)) < 1e-6, 'gull a=π/2 faces -X');
  }

  function makeToonGradient() {
    var c = document.createElement('canvas');
    c.width = 4;
    c.height = 1;
    var g = c.getContext('2d');
    var stops = ['#3a4154', '#7e8799', '#e7ecf3', '#ffffff'];
    for (var i = 0; i < stops.length; i++) {
      g.fillStyle = stops[i];
      g.fillRect(i, 0, 1, 1);
    }
    var tex = new THREE.CanvasTexture(c);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.LinearSRGBColorSpace;
    return tex;
  }

  function makeRadial(stops) {
    var c = document.createElement('canvas');
    c.width = c.height = 128;
    var g = c.getContext('2d');
    var grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (var i = 0; i < stops.length; i++) grd.addColorStop(stops[i][0], stops[i][1]);
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    var tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  function makeClockDial() {
    var c = document.createElement('canvas');
    c.width = c.height = 256;
    var g = c.getContext('2d');
    g.fillStyle = '#f4efe4';
    g.beginPath();
    g.arc(128, 128, 128, 0, TAU);
    g.fill();
    g.strokeStyle = '#1c2433';
    g.lineWidth = 14;
    g.beginPath();
    g.arc(128, 128, 108, 0, TAU);
    g.stroke();
    g.strokeStyle = '#c6a15a';
    g.lineWidth = 6;
    g.beginPath();
    g.arc(128, 128, 96, 0, TAU);
    g.stroke();
    for (var i = 0; i < 12; i++) {
      var a = (i / 12) * TAU - PI / 2;
      var inner = i % 3 === 0 ? 70 : 86;
      g.strokeStyle = '#1c2433';
      g.lineWidth = i % 3 === 0 ? 8 : 4;
      g.beginPath();
      g.moveTo(128 + Math.cos(a) * inner, 128 + Math.sin(a) * inner);
      g.lineTo(128 + Math.cos(a) * 100, 128 + Math.sin(a) * 100);
      g.stroke();
    }
    var tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  function makeUnionJack() {
    var c = document.createElement('canvas');
    c.width = 120;
    c.height = 72;
    var g = c.getContext('2d');
    g.fillStyle = '#012169';
    g.fillRect(0, 0, 120, 72);
    g.strokeStyle = '#ffffff';
    g.lineWidth = 14;
    g.beginPath();
    g.moveTo(0, 0); g.lineTo(120, 72);
    g.moveTo(120, 0); g.lineTo(0, 72);
    g.stroke();
    g.strokeStyle = '#c8102e';
    g.lineWidth = 7;
    g.beginPath();
    g.moveTo(0, 0); g.lineTo(120, 72);
    g.moveTo(120, 0); g.lineTo(0, 72);
    g.stroke();
    g.strokeStyle = '#ffffff';
    g.lineWidth = 18;
    g.beginPath();
    g.moveTo(60, 0); g.lineTo(60, 72);
    g.moveTo(0, 36); g.lineTo(120, 36);
    g.stroke();
    g.strokeStyle = '#c8102e';
    g.lineWidth = 10;
    g.beginPath();
    g.moveTo(60, 0); g.lineTo(60, 72);
    g.moveTo(0, 36); g.lineTo(120, 36);
    g.stroke();
    var tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  function blendNum(key, weights) {
    var s = 0;
    var a = 0;
    for (var i = 0; i < 4; i++) {
      var w = weights[i];
      if (w < 0.0001) continue;
      s += SEASONS[i][key] * w;
      a += w;
    }
    return s / (a || 1);
  }

  var _blend = new THREE.Color();
  function blendColor(out, key, weights) {
    var r = 0;
    var g = 0;
    var b = 0;
    var a = 0;
    for (var i = 0; i < 4; i++) {
      var w = weights[i];
      if (w < 0.0001) continue;
      _blend.set(SEASONS[i][key]);
      r += _blend.r * w;
      g += _blend.g * w;
      b += _blend.b * w;
      a += w;
    }
    if (a <= 0) a = 1;
    out.setRGB(r / a, g / a, b / a);
    return out;
  }

  /**
   * 日夜：真實時間 15 秒走完 0→1。
   * 太陽角以正午 t=0.25 為 0：位置 (sin θ · R, cos θ · R, sin θ · 10)。
   * 燈光視窗與太陽高度分開——黃昏 t=0.43 亮燈，黎明前 t=0.90 關燈，
   * 當時太陽仍在地平線下，所以不是「看到太陽才關燈」。
   */
  function DayNightCycle() {
    this.t = 0.18;
    this.speed = 1;
    this.lights = 0;
    this._lightTarget = 0;
    this.twActive = false;
    this.twFrom = 0;
    this.twDelta = 0;
    this.twAge = 0;
    this.twDur = 1;
    this._sun = new THREE.Vector3();
  }

  DayNightCycle.prototype.update = function (dt) {
    if (this.twActive) {
      this.twAge += dt;
      var u = clamp(this.twAge / this.twDur, 0, 1);
      var s = smooth(u);
      this.t = (this.twFrom + this.twDelta * s) % 1;
      if (u >= 1) this.twActive = false;
    } else {
      this.t = (this.t + (dt * this.speed) / DAY_SECONDS) % 1;
    }
    var on = (this.t >= LIGHTS_ON && this.t < LIGHTS_OFF) ? 1 : 0;
    this.lights += (on - this.lights) * expEase(dt, 4.5);
  };

  DayNightCycle.prototype.sunPosition = function (out) {
    var ang = (this.t - 0.25) * TAU;
    var R = 46;
    out.set(Math.sin(ang) * R, Math.cos(ang) * R * 0.92, Math.sin(ang) * 10);
    return out;
  };

  DayNightCycle.prototype.tweenTo = function (target) {
    var delta = target - this.t;
    if (delta < 0.02) delta += 1;
    this.twFrom = this.t;
    this.twDelta = delta;
    this.twAge = 0;
    this.twDur = Math.min(1.7, 0.45 + delta * 1.35);
    this.twActive = true;
  };

  DayNightCycle.prototype.jumpNext = function () {
    var next = PHASES[0].t;
    for (var i = 0; i < PHASES.length; i++) {
      if (PHASES[i].t > this.t + 0.025) { next = PHASES[i].t; break; }
    }
    this.tweenTo(next);
  };

  DayNightCycle.prototype.jumpPrev = function () {
    var prev = PHASES[PHASES.length - 1].t;
    for (var i = PHASES.length - 1; i >= 0; i--) {
      if (PHASES[i].t < this.t - 0.025) { prev = PHASES[i].t; break; }
    }
    this.tweenTo(prev);
  };

  DayNightCycle.prototype.phase = function () {
    var t = this.t;
    if (t >= LIGHTS_ON && t < 0.52) return PHASES[1];
    if (t >= 0.52 && t < LIGHTS_OFF) return PHASES[2];
    if (t >= LIGHTS_OFF || t < 0.08) return PHASES[3];
    return PHASES[0];
  };

  /**
   * 四季：每季 SEASON_HOLD 秒滿季，接著 SEASON_FADE 秒平滑交叉到下一季。
   * 手動切換另外用 1.25 秒從目前權重補到目標，結束後把時鐘對齊該季中段，避免跳變。
   */
  function SeasonCycle() {
    this.weights = [1, 0, 0, 0];
    this.elapsed = 2;
    this.manual = null;
  }

  SeasonCycle.prototype.span = function () { return SEASON_HOLD + SEASON_FADE; };

  SeasonCycle.prototype.update = function (dt) {
    if (this.manual) {
      this.manual.age += dt;
      var u = clamp(this.manual.age / this.manual.dur, 0, 1);
      var s = smooth(u);
      var from = this.manual.from;
      for (var i = 0; i < 4; i++) {
        var target = i === this.manual.index ? 1 : 0;
        this.weights[i] = from[i] * (1 - s) + target * s;
      }
      if (u >= 1) {
        this.elapsed = this.manual.index * this.span() + SEASON_HOLD * 0.45;
        this.manual = null;
      }
      return;
    }
    this.elapsed += dt;
    var span = this.span();
    var e = this.elapsed % (span * 4);
    var idx = Math.floor(e / span) % 4;
    var local = e - idx * span;
    for (var j = 0; j < 4; j++) this.weights[j] = 0;
    if (local <= SEASON_HOLD) {
      this.weights[idx] = 1;
    } else {
      var f = smooth((local - SEASON_HOLD) / SEASON_FADE);
      this.weights[idx] = 1 - f;
      this.weights[(idx + 1) % 4] = f;
    }
  };

  SeasonCycle.prototype.setSeason = function (id) {
    var index = 0;
    for (var i = 0; i < SEASONS.length; i++) if (SEASONS[i].id === id) index = i;
    this.manual = {
      index: index,
      from: this.weights.slice(),
      age: 0,
      dur: 1.25
    };
  };

  SeasonCycle.prototype.dominant = function () {
    var best = 0;
    for (var i = 1; i < 4; i++) if (this.weights[i] > this.weights[best]) best = i;
    return SEASONS[best];
  };

  function LightBank() {
    this.mats = [];
    this.lamps = [];
  }

  LightBank.prototype.addMat = function (mat, base) {
    mat.userData.baseEmissive = base;
    mat.emissiveIntensity = 0;
    this.mats.push(mat);
  };

  LightBank.prototype.addLamp = function (light, base) {
    light.intensity = 0;
    this.lamps.push({ light: light, base: base });
  };

  LightBank.prototype.apply = function (level) {
    for (var i = 0; i < this.mats.length; i++) {
      var m = this.mats[i];
      m.emissiveIntensity = level * m.userData.baseEmissive;
    }
    for (var j = 0; j < this.lamps.length; j++) {
      this.lamps[j].light.intensity = level * this.lamps[j].base;
    }
  };

  function CameraRig(camera, canvas) {
    this.camera = camera;
    this.canvas = canvas;
    this.target = new THREE.Vector3(0, 1.65, 0.2);
    this.theta = 0.5;
    this.thetaTarget = 0.5;
    this.phi = 1.24;
    this.phiTarget = 1.24;
    this.radius = 40;
    this.radiusTarget = 40;
    this.userZoomed = false;
    this.dragging = false;
    this.lastX = 0;
    this.lastY = 0;
    this.idle = 0;
    this._offset = new THREE.Vector3();
    this._w = 1;
    this._h = 1;
    var self = this;
    canvas.addEventListener('pointerdown', function (e) { self.onDown(e); });
    canvas.addEventListener('pointermove', function (e) { self.onMove(e); });
    window.addEventListener('pointerup', function (e) { self.onUp(e); });
    canvas.addEventListener('wheel', function (e) { self.onWheel(e); }, { passive: false });
    canvas.addEventListener('dblclick', function () { self.reset(); });
    canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  }

  CameraRig.prototype.onDown = function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.dragging = true;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.idle = 0;
    try { this.canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  };

  CameraRig.prototype.onMove = function (e) {
    if (!this.dragging) return;
    var dx = e.clientX - this.lastX;
    var dy = e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    if (dx === 0 && dy === 0) return;
    // 與 OrbitControls 同號：右拖減少 theta，下拖減少 phi（相機抬高）。動畫迴圈不在這裡暫停。
    this.thetaTarget -= dx * 0.0055;
    this.phiTarget = clamp(this.phiTarget - dy * 0.0036, PHI_MIN, PHI_MAX);
    this.idle = 0;
  };

  CameraRig.prototype.onUp = function () { this.dragging = false; };

  CameraRig.prototype.onWheel = function (e) {
    e.preventDefault();
    var scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 80 : 1;
    this.radiusTarget = clamp(this.radiusTarget + e.deltaY * 0.01 * scale, 18, 58);
    this.userZoomed = true;
    this.idle = 0;
  };

  CameraRig.prototype.fit = function (w, h) {
    this._w = w;
    this._h = h;
    var aspect = w / Math.max(h, 1);
    var short = h < 260;
    this.camera.fov = short ? 50 : (aspect < 1 ? 54 : 43);
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    if (!this.userZoomed) this.radiusTarget = short ? 46 : (h < 460 ? 42 : 40);
  };

  CameraRig.prototype.reset = function () {
    this.thetaTarget = 0.5;
    this.phiTarget = 1.24;
    this.userZoomed = false;
    this.fit(this._w, this._h);
  };

  CameraRig.prototype.update = function (dt) {
    this.idle += dt;
    if (!this.dragging && this.idle > 3.2) this.thetaTarget += dt * 0.055;
    var k = expEase(dt, 7);
    this.theta += (this.thetaTarget - this.theta) * k;
    this.phi += (this.phiTarget - this.phi) * k;
    this.radius += (this.radiusTarget - this.radius) * k;
    cameraOffset(this.theta, this.phi, this.radius, this._offset);
    this.camera.position.copy(this.target).add(this._offset);
    this.camera.lookAt(this.target);
  };

  /**
   * 粒子池：楓葉與雪花都在啟動時一次配置，之後只改寫位置。
   * 落到島面以下就收回頂端，不 new、不從場景移除。
   * 繪製數量隨季節權重改變，其餘實例繼續積分，季切換時不會成片冒出來。
   */
  function WeatherSystem(scene, leafGeo, snowMap) {
    this.rand = mulberry32(0x51a7);
    this.leafDraw = 0;
    this.snowDraw = 0;
    this.drawn = 0;
    this._diskX = 0;
    this._diskZ = 0;
    this._dummy = new THREE.Object3D();

    // InstancedMesh 的 instanceColor 在這版 WebGL 程式裡會乘成黑色，
    // 所以楓葉用單一暖橘色，不走頂點色。
    var leafMat = new THREE.MeshBasicMaterial({ color: 0xe25822, side: THREE.DoubleSide });
    this.leaves = new THREE.InstancedMesh(leafGeo, leafMat, LEAF_MAX);
    this.leaves.frustumCulled = false;
    this.leaves.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.leafState = new Array(LEAF_MAX);
    for (var i = 0; i < LEAF_MAX; i++) {
      var p = this._spawnLeaf(true);
      this.leafState[i] = p;
      this._writeLeaf(i, p);
    }
    this.leaves.count = 0;
    scene.add(this.leaves);

    this.snowState = new Array(SNOW_MAX);
    this.snowPos = new Float32Array(SNOW_MAX * 3);
    for (var s = 0; s < SNOW_MAX; s++) {
      var flake = this._spawnSnow(true);
      this.snowState[s] = flake;
      this.snowPos[s * 3] = flake.x;
      this.snowPos[s * 3 + 1] = flake.y;
      this.snowPos[s * 3 + 2] = flake.z;
    }
    var snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute('position', new THREE.BufferAttribute(this.snowPos, 3));
    snowGeo.setDrawRange(0, 0);
    var snowMat = new THREE.PointsMaterial({
      color: 0xf7fbff,
      map: snowMap,
      size: 0.34,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      sizeAttenuation: true
    });
    this.snow = new THREE.Points(snowGeo, snowMat);
    this.snow.frustumCulled = false;
    scene.add(this.snow);

    var mistMap = makeRadial([
      [0, 'rgba(232,242,250,0.92)'],
      [0.45, 'rgba(214,230,242,0.62)'],
      [0.78, 'rgba(214,230,242,0.22)'],
      [1, 'rgba(214,230,242,0)']
    ]);
    this.mistMat = new THREE.SpriteMaterial({
      map: mistMap,
      color: 0xd7e7f4,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false
    });
    this.mist = [];
    this.mistBase = [];
    for (var m = 0; m < 8; m++) {
      var sp = new THREE.Sprite(this.mistMat);
      var ang = (m / 8) * TAU;
      var rad = 4 + (m % 3) * 2.1;
      var base = {
        x: Math.cos(ang) * rad,
        z: Math.sin(ang) * rad * 0.75,
        y: 0.45 + (m % 4) * 0.28,
        sc: 7.2 + (m % 3) * 1.6,
        phase: m * 1.3
      };
      this.mistBase.push(base);
      sp.position.set(base.x, base.y, base.z);
      sp.scale.set(base.sc, base.sc * 0.55, 1);
      scene.add(sp);
      this.mist.push(sp);
    }
  }

  WeatherSystem.prototype._disk = function (radius) {
    var a = this.rand() * TAU;
    var d = Math.sqrt(this.rand()) * radius;
    this._diskX = Math.cos(a) * d;
    this._diskZ = Math.sin(a) * d;
  };

  WeatherSystem.prototype._spawnLeaf = function (scatter) {
    this._disk(10.5);
    return {
      x: this._diskX,
      y: scatter ? this.rand() * 16 : 12 + this.rand() * 7,
      z: this._diskZ,
      vx: (this.rand() - 0.5) * 0.35,
      vy: -(0.85 + this.rand() * 1.15),
      vz: (this.rand() - 0.5) * 0.35,
      phase: this.rand() * TAU,
      sway: 0.45 + this.rand() * 0.7,
      rx: this.rand() * TAU,
      ry: this.rand() * TAU,
      rz: this.rand() * TAU,
      vrx: (this.rand() - 0.5) * 2.4,
      vry: (this.rand() - 0.5) * 2.8,
      vrz: 1.2 + this.rand() * 2.2,
      sc: 0.75 + this.rand() * 0.7
    };
  };

  WeatherSystem.prototype._spawnSnow = function (scatter) {
    this._disk(11);
    return {
      x: this._diskX,
      y: scatter ? this.rand() * 18 : 12 + this.rand() * 8,
      z: this._diskZ,
      vy: -(0.7 + this.rand() * 1.15),
      phase: this.rand() * TAU,
      drift: 0.25 + this.rand() * 0.55
    };
  };

  WeatherSystem.prototype._writeLeaf = function (i, p) {
    var d = this._dummy;
    d.position.set(p.x, p.y, p.z);
    d.rotation.set(p.rx, p.ry, p.rz);
    d.scale.setScalar(p.sc);
    d.updateMatrix();
    this.leaves.setMatrixAt(i, d.matrix);
  };

  WeatherSystem.prototype._recycleY = function (p, islandY, scatterY) {
    this._disk(10.5);
    p.x = this._diskX;
    p.z = this._diskZ;
    p.y = islandY + scatterY;
  };

  WeatherSystem.prototype.update = function (dt, time, env, islandY) {
    var leafN = Math.round(clamp(env.leaves, 0, 1) * LEAF_MAX);
    var snowN = Math.round(clamp(env.snow, 0, 1) * SNOW_MAX);
    var gust = env.gust;

    for (var i = 0; i < LEAF_MAX; i++) {
      var p = this.leafState[i];
      // 左右擺：正弦橫風；自轉：三軸角速度。兩者都在固定陣列上積分。
      var sway = Math.sin(time * 1.7 + p.phase) * p.sway;
      p.x += (p.vx + sway + gust * 0.85) * dt;
      p.z += (p.vz + Math.cos(time * 1.25 + p.phase) * 0.32) * dt;
      p.y += p.vy * dt;
      p.rx += p.vrx * dt;
      p.ry += p.vry * dt;
      p.rz += p.vrz * dt;
      if (p.y < islandY - 1.1 || p.x * p.x + p.z * p.z > 420) {
        this._recycleY(p, islandY, 12 + this.rand() * 6);
      }
      if (i < leafN) this._writeLeaf(i, p);
    }
    this.leaves.count = leafN;
    if (leafN > 0) this.leaves.instanceMatrix.needsUpdate = true;
    this.leafDraw = leafN;

    var pos = this.snowPos;
    for (var s = 0; s < SNOW_MAX; s++) {
      var f = this.snowState[s];
      f.x += (Math.sin(time * 0.85 + f.phase) * f.drift + gust * 0.25) * dt;
      f.z += Math.cos(time * 0.62 + f.phase) * f.drift * 0.65 * dt;
      f.y += f.vy * dt;
      if (f.y < islandY - 0.6 || f.x * f.x + f.z * f.z > 460) {
        this._recycleY(f, islandY, 13 + this.rand() * 7);
      }
      pos[s * 3] = f.x;
      pos[s * 3 + 1] = f.y;
      pos[s * 3 + 2] = f.z;
    }
    this.snow.geometry.attributes.position.needsUpdate = true;
    this.snow.geometry.setDrawRange(0, snowN);
    this.snowDraw = snowN;

    var mist = env.mist;
    this.mistMat.opacity = mist * 0.78;
    for (var m = 0; m < this.mist.length; m++) {
      var base = this.mistBase[m];
      var sp = this.mist[m];
      var visible = mist > 0.03;
      sp.visible = visible;
      if (!visible) continue;
      sp.position.set(
        base.x + Math.sin(time * 0.18 + base.phase) * 1.4,
        islandY + base.y + Math.sin(time * 0.4 + base.phase) * 0.25,
        base.z + Math.cos(time * 0.15 + base.phase) * 1.1
      );
    }
    this.drawn = leafN + snowN + (mist > 0.03 ? this.mist.length : 0);
  };

  function addOutline(mesh, scale) {
    var mat = addOutline.mat;
    var o = new THREE.Mesh(mesh.geometry, mat);
    o.scale.setScalar(scale || 1.035);
    o.castShadow = false;
    o.receiveShadow = false;
    o.raycast = function () {};
    mesh.add(o);
    return mesh;
  }

  function solidify(mesh, cast) {
    mesh.castShadow = cast !== false;
    mesh.receiveShadow = true;
    return mesh;
  }

  function box(w, h, d, mat, x, y, z, parent) {
    var m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    if (parent) parent.add(m);
    return m;
  }

  function cylBetween(parent, ax, ay, az, bx, by, bz, radius, mat, segs) {
    var dx = bx - ax;
    var dy = by - ay;
    var dz = bz - az;
    var len = Math.hypot(dx, dy, dz) || 0.001;
    var geo = new THREE.CylinderGeometry(radius, radius, len, segs || 6);
    var m = new THREE.Mesh(geo, mat);
    m.position.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
    var dir = new THREE.Vector3(dx / len, dy / len, dz / len);
    m.quaternion.setFromUnitVectors(UP, dir);
    parent.add(m);
    solidify(m, false);
    return m;
  }

  function BigBen(parent, mats, lights) {
    this.hands = [];
    var g = new THREE.Group();
    g.position.set(0, 0, -2.15);
    parent.add(g);
    this.group = g;

    var plinth = solidify(box(2.15, 0.42, 2.15, mats.benStone, 0, 0.21, 0, g));
    addOutline(plinth, 1.03);
    var shaft = solidify(box(1.52, 5.7, 1.52, mats.benStone, 0, 3.27, 0, g));
    addOutline(shaft, 1.028);
    var band = box(1.72, 0.16, 1.72, mats.gold, 0, 6.18, 0, g);
    solidify(band, false);
    var clockBlock = solidify(box(1.92, 1.55, 1.92, mats.benStone, 0, 7.05, 0, g));
    addOutline(clockBlock, 1.03);
    var belfry = solidify(box(1.38, 1.55, 1.38, mats.benDark, 0, 8.6, 0, g));
    addOutline(belfry, 1.03);
    var roof = new THREE.Mesh(new THREE.ConeGeometry(0.95, 1.55, 4), mats.roofSlate);
    roof.position.y = 10.15;
    g.add(roof);
    solidify(roof);
    addOutline(roof, 1.04);
    var tip = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.7, 6), mats.gold);
    tip.position.y = 11.2;
    g.add(tip);
    var orb = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), mats.gold);
    orb.position.y = 10.85;
    g.add(orb);

    var door = box(0.38, 0.7, 0.08, mats.door, 0, 0.55, 1.08, g);
    solidify(door, false);

    var winGeo = new THREE.BoxGeometry(0.16, 0.24, 0.05);
    var wins = new THREE.InstancedMesh(winGeo, mats.windowWarm, 48);
    wins.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    var dummy = new THREE.Object3D();
    var n = 0;
    var faces = [
      { x: 0, z: 0.78, ry: 0 },
      { x: 0, z: -0.78, ry: PI },
      { x: 0.78, z: 0, ry: PI / 2 },
      { x: -0.78, z: 0, ry: -PI / 2 }
    ];
    for (var f = 0; f < faces.length; f++) {
      for (var row = 0; row < 6; row++) {
        for (var col = -1; col <= 1; col += 2) {
          dummy.position.set(faces[f].x + (faces[f].ry === 0 || faces[f].ry === PI ? col * 0.28 : 0), 1.35 + row * 0.72, faces[f].z + (faces[f].ry === PI / 2 || faces[f].ry === -PI / 2 ? col * 0.28 : 0));
          dummy.rotation.set(0, faces[f].ry, 0);
          dummy.updateMatrix();
          wins.setMatrixAt(n++, dummy.matrix);
        }
      }
    }
    wins.count = n;
    g.add(wins);

    for (var b = 0; b < 4; b++) {
      var yaw = b * PI / 2;
      var arch = box(0.46, 0.7, 0.08, mats.belfry, Math.sin(yaw) * 0.7, 8.65, Math.cos(yaw) * 0.7, g);
      arch.rotation.y = yaw;
    }

    var dialMap = mats.dialMap;
    for (var c = 0; c < 4; c++) {
      var yawC = c * (PI / 2);
      var cg = new THREE.Group();
      // rotation.y = θ 把本地 +Z 送到 (sin θ, 0, cos θ)，鐘面因此朝外。
      cg.rotation.y = yawC;
      cg.position.set(Math.sin(yawC) * 0.98, 7.05, Math.cos(yawC) * 0.98);
      var dial = new THREE.Mesh(new THREE.CircleGeometry(0.62, 28), mats.dial);
      cg.add(dial);
      var rim = new THREE.Mesh(new THREE.RingGeometry(0.58, 0.68, 28), mats.gold);
      rim.position.z = -0.01;
      cg.add(rim);
      var hour = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.34, 0.03), mats.hand);
      hour.geometry.translate(0, 0.14, 0.04);
      var minute = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.48, 0.03), mats.hand);
      minute.geometry.translate(0, 0.2, 0.055);
      var second = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.54, 0.02), mats.handRed);
      second.geometry.translate(0, 0.22, 0.07);
      cg.add(hour, minute, second);
      var cap = new THREE.Mesh(new THREE.CircleGeometry(0.05, 10), mats.hand);
      cap.position.z = 0.08;
      cg.add(cap);
      g.add(cg);
      this.hands.push(hour, minute, second);
    }
    void dialMap;

    var flag = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.42), mats.flag);
    flag.position.set(0.36, 0, 0);
    this.flag = new THREE.Group();
    this.flag.position.set(0.15, 10.35, 0);
    this.flag.add(flag);
    g.add(this.flag);

    var lamp = new THREE.PointLight(0xffc27a, 0, 16, 2);
    lamp.position.set(0, 8.7, 0);
    g.add(lamp);
    lights.addLamp(lamp, 36);
    lights.addMat(mats.windowWarm, 1.15);
    lights.addMat(mats.belfry, 1.35);
    lights.addMat(mats.dial, 0.55);
  }

  BigBen.prototype.update = function (time, dayT, gust) {
    var hourA = -dayT * TAU;
    var minA = -time * TAU / 48;
    var secA = -time * TAU / 8;
    var hands = this.hands;
    for (var i = 0; i < hands.length; i += 3) {
      hands[i].rotation.z = hourA;
      hands[i + 1].rotation.z = minA;
      hands[i + 2].rotation.z = secA;
    }
    this.flag.rotation.y = Math.sin(time * 2.2) * 0.4 + gust * 0.25;
  };

  function LondonEye(parent, mats, lights) {
    var root = new THREE.Group();
    root.position.set(-7.15, 0, 0.2);
    parent.add(root);
    this.group = root;
    this.capsules = [];

    var deck = solidify(box(2.4, 0.16, 1.3, mats.stone, 0, 0.08, 0.2, root), false);
    var wheel = new THREE.Group();
    wheel.position.y = 4.25;
    root.add(wheel);
    this.wheel = wheel;

    var torus = new THREE.Mesh(new THREE.TorusGeometry(3.42, 0.075, 8, 48), mats.eyeWhite);
    wheel.add(torus);
    solidify(torus);
    addOutline(torus, 1.08);
    var hub = new THREE.Mesh(new THREE.SphereGeometry(0.36, 14, 10), mats.eyeWhite);
    wheel.add(hub);
    solidify(hub);
    var axle = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.7, 8), mats.eyeRed);
    axle.rotation.x = PI / 2;
    wheel.add(axle);

    var spokeGeo = new THREE.CylinderGeometry(0.03, 0.03, 3.42, 5);
    var capGeo = new THREE.CapsuleGeometry(0.2, 0.42, 2, 6);
    for (var i = 0; i < 12; i++) {
      var a = (i / 12) * TAU;
      var dir = new THREE.Vector3(Math.cos(a), Math.sin(a), 0);
      var spoke = new THREE.Mesh(spokeGeo, mats.metal);
      spoke.position.copy(dir).multiplyScalar(1.71);
      spoke.quaternion.setFromUnitVectors(UP, dir);
      wheel.add(spoke);
      var cap = new THREE.Mesh(capGeo, mats.capsule);
      cap.position.copy(dir).multiplyScalar(3.05);
      wheel.add(cap);
      this.capsules.push(cap);
    }

    cylBetween(root, -1.7, 0, 0.85, 0, 4.25, 0, 0.09, mats.eyeWhite, 7);
    cylBetween(root, 1.7, 0, 0.85, 0, 4.25, 0, 0.09, mats.eyeWhite, 7);
    cylBetween(root, 0, 0, 1.15, 0, 4.25, 0, 0.07, mats.metal, 6);

    var lamp = new THREE.PointLight(0xd7e8ff, 0, 14, 2);
    lamp.position.set(0, 4.25, 0.4);
    root.add(lamp);
    lights.addLamp(lamp, 28);
    lights.addMat(mats.capsule, 0.85);
  }

  LondonEye.prototype.update = function (dt) {
    this.wheel.rotation.z += dt * 0.16;
    var rz = this.wheel.rotation.z;
    for (var i = 0; i < this.capsules.length; i++) this.capsules[i].rotation.z = -rz;
  };

  function TowerBridge(parent, mats, lights) {
    var root = new THREE.Group();
    root.position.set(2.35, 0, 3.55);
    parent.add(root);
    this.group = root;
    this.flags = [];
    this.wheels = [];

    var deck = solidify(box(7.4, 0.16, 1.05, mats.path, 0, 1.05, 0, root));
    addOutline(deck, 1.02);
    var blueSkirt = box(7.2, 0.22, 1.12, mats.bridgeBlue, 0, 0.86, 0, root);

    for (var side = -1; side <= 1; side += 2) {
      var x = side * 2.55;
      var pier = solidify(box(1.05, 0.7, 1.35, mats.stone, x, 0.35, 0, root));
      var tower = solidify(box(0.92, 3.5, 1.2, mats.bridgeWhite, x, 2.45, 0, root));
      addOutline(tower, 1.03);
      var band = box(1.0, 0.18, 1.28, mats.bridgeBlue, x, 3.15, 0, root);
      var roof = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.05, 4), mats.bridgeBlue);
      roof.position.set(x, 4.7, 0);
      root.add(roof);
      solidify(roof);
      addOutline(roof, 1.05);
      var finial = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.38, 6), mats.gold);
      finial.position.set(x, 5.35, 0);
      root.add(finial);
      box(0.28, 0.42, 0.06, mats.windowWarm, x, 2.3, 0.62, root);
      box(0.28, 0.42, 0.06, mats.windowWarm, x, 3.55, 0.62, root);
      box(0.5, 0.28, 0.06, mats.belfry, x, 4.15, 0.62, root);

      var pivot = new THREE.Group();
      pivot.position.set(x + side * 0.35, 5.15, 0);
      var flag = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.36), mats.flag);
      flag.position.x = side * 0.31;
      flag.scale.x = side;
      pivot.add(flag);
      root.add(pivot);
      this.flags.push(pivot);

      var lamp = new THREE.PointLight(0xffc27a, 0, 9, 2);
      lamp.position.set(x, 3.3, 0.3);
      root.add(lamp);
      lights.addLamp(lamp, 22);
      void pier;
      void band;
      void blueSkirt;
    }

    var walk = solidify(box(5.15, 0.42, 0.62, mats.bridgeWhite, 0, 3.85, 0, root));
    addOutline(walk, 1.03);
    box(3.6, 0.16, 0.66, mats.bridgeBlue, 0, 4.12, 0, root);
    for (var w = -1; w <= 1; w++) {
      box(0.22, 0.22, 0.05, mats.windowWarm, w * 0.7, 3.85, 0.32, root);
    }

    var chainMat = mats.metal;
    var curveA = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-2.55, 4.35, 0.42),
      new THREE.Vector3(0, 2.15, 0.42),
      new THREE.Vector3(2.55, 4.35, 0.42)
    ]);
    var curveB = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-2.55, 4.35, -0.42),
      new THREE.Vector3(0, 2.15, -0.42),
      new THREE.Vector3(2.55, 4.35, -0.42)
    ]);
    root.add(new THREE.Mesh(new THREE.TubeGeometry(curveA, 24, 0.035, 5, false), chainMat));
    root.add(new THREE.Mesh(new THREE.TubeGeometry(curveB, 24, 0.035, 5, false), chainMat));
    for (var h = -3; h <= 3; h++) {
      if (Math.abs(h) > 2.2) continue;
      cylBetween(root, h * 0.55, 1.15, 0.42, h * 0.55, 2.3 + Math.cos((h / 3) * PI) * 0.15, 0.42, 0.02, chainMat, 4);
    }

    this.bus = makeBus(root, mats);
    this.bus.group.position.y = 1.14;
  }

  function makeBus(parent, mats) {
    var g = new THREE.Group();
    var body = solidify(box(1.28, 0.42, 0.5, mats.bus, 0, 0.38, 0, g));
    addOutline(body, 1.04);
    var upper = solidify(box(1.16, 0.34, 0.48, mats.bus, -0.02, 0.74, 0, g));
    addOutline(upper, 1.04);
    box(0.9, 0.16, 0.5, mats.windowCool, 0.02, 0.74, 0, g);
    box(0.05, 0.22, 0.34, mats.windowCool, 0.66, 0.4, 0, g);
    var wgeo = new THREE.CylinderGeometry(0.12, 0.12, 0.08, 8);
    wgeo.rotateX(PI / 2);
    var wheels = [];
    for (var i = 0; i < 2; i++) {
      for (var k = 0; k < 2; k++) {
        var w = new THREE.Mesh(wgeo, mats.hand);
        w.position.set(i ? 0.4 : -0.4, 0.12, k ? 0.26 : -0.26);
        g.add(w);
        wheels.push(w);
      }
    }
    parent.add(g);
    return { group: g, wheels: wheels };
  }

  TowerBridge.prototype.update = function (time, gust) {
    for (var i = 0; i < this.flags.length; i++) {
      this.flags[i].rotation.y = Math.sin(time * 2.5 + i) * 0.45 + gust * 0.2;
    }
    var dir = Math.cos(time * 0.42);
    this.bus.group.position.x = Math.sin(time * 0.42) * 1.35;
    this.bus.group.rotation.y = dir >= 0 ? 0 : PI;
    var spin = dir >= 0 ? 1 : -1;
    for (var w = 0; w < this.bus.wheels.length; w++) {
      this.bus.wheels[w].rotation.z = time * 5 * spin;
    }
  };

  function blocked(x, z) {
    if (x * x + z * z > 104) return true;
    if (x > -5.5 && x < 10.2 && z > 1.75 && z < 5.45) return true;
    if (Math.hypot(x, z + 2.15) < 1.7) return true;
    if (Math.hypot(x + 7.15, z - 0.2) < 1.8) return true;
    if (Math.abs(x - 2.35) < 3.4 && Math.abs(z - 3.55) < 1.3) return true;
    if (z < -6.4 && Math.abs(x) > 3.2 && Math.abs(x) < 9.2) return true;
    return false;
  }

  function Island(scene, mats, lights) {
    var g = new THREE.Group();
    scene.add(g);
    this.group = g;
    this.mats = mats;
    this.snowMeshes = [];
    this.flags = [];

    var grass = new THREE.Mesh(new THREE.CylinderGeometry(11.25, 10.9, 0.72, 40), mats.grass);
    grass.position.y = -0.36;
    g.add(grass);
    solidify(grass);
    addOutline(grass, 1.012);

    var lip = new THREE.Mesh(new THREE.CylinderGeometry(11.45, 11.35, 0.22, 40), mats.dirt);
    lip.position.y = -0.62;
    g.add(lip);
    solidify(lip, false);

    var rock1 = new THREE.Mesh(new THREE.CylinderGeometry(10.2, 6.4, 1.7, 9), mats.rock);
    rock1.position.y = -1.55;
    g.add(rock1);
    solidify(rock1);
    addOutline(rock1, 1.02);

    var rock2 = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 2.4, 1.8, 7), mats.rockDark);
    rock2.position.y = -3.2;
    g.add(rock2);
    solidify(rock2);
    addOutline(rock2, 1.025);

    var tip = new THREE.Mesh(new THREE.ConeGeometry(2.3, 1.7, 7), mats.rockDark);
    tip.position.y = -4.85;
    g.add(tip);
    solidify(tip);

    var crystalGeo = new THREE.ConeGeometry(0.28, 1.15, 5);
    var spots = [[4.2, 1.2, 0.4], [-4.6, -1.4, 1.1], [1.2, 6.2, 2.2], [-2.4, 5.4, 0.6], [6.4, -3.6, 1.6]];
    for (var c = 0; c < spots.length; c++) {
      var crystal = new THREE.Mesh(crystalGeo, c % 2 ? mats.crystalB : mats.crystalA);
      crystal.position.set(spots[c][0], -3.4, spots[c][1]);
      crystal.rotation.z = 0.7;
      crystal.rotation.y = spots[c][2];
      g.add(crystal);
    }

    this.water = makeWater(mats);
    this.water.position.set(2.35, 0.045, 3.55);
    g.add(this.water);
    box(15.2, 0.26, 0.24, mats.stone, 2.35, 0.13, 3.55 - 1.82, g);
    box(15.2, 0.26, 0.24, mats.stone, 2.35, 0.13, 3.55 + 1.82, g);
    box(0.24, 0.26, 3.5, mats.stone, 2.35 - 7.7, 0.13, 3.55, g);

    this.falls = [];
    for (var fi = 0; fi < 2; fi++) {
      var fall = makeFall();
      fall.position.set(10.45, -1.15, 3.55 + (fi ? 0.1 : -0.06));
      fall.scale.x = fi ? 0.72 : 1;
      g.add(fall);
      this.falls.push(fall);
    }

    this.boat = makeBoat(g, mats);

    pathBox(g, mats.path, 0, 0.03, -0.55, 1.15, 0.05, 3.2, 0);
    pathBox(g, mats.path, -3.3, 0.03, 0.15, 5.2, 0.05, 0.9, 0.15);
    pathBox(g, mats.path, 1.4, 0.03, 1.15, 2.6, 0.05, 0.85, -0.4);

    this.bigBen = new BigBen(g, mats, lights);
    this.eye = new LondonEye(g, mats, lights);
    this.bridge = new TowerBridge(g, mats, lights);

    this._buildHouses(g, mats);
    this._buildTrees(g, mats);
    this._buildProps(g, mats, lights);
    this._buildFlowers(g, mats);

    this.snowCap = null;
  }

  function pathBox(parent, mat, x, y, z, w, h, d, rot) {
    var m = box(w, h, d, mat, x, y, z, parent);
    m.rotation.y = rot;
    solidify(m, false);
    return m;
  }

  function makeWater() {
    var geo = new THREE.PlaneGeometry(15.1, 3.35, 32, 8);
    geo.rotateX(-PI / 2);
    var mat = new THREE.ShaderMaterial({
      transparent: false,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uDeep: { value: new THREE.Color(0x1478b0) },
        uShallow: { value: new THREE.Color(0x9adff0) }
      },
      vertexShader: [
        'varying vec2 vUv;',
        'varying float vWave;',
        'uniform float uTime;',
        'void main() {',
        '  vUv = uv;',
        '  vec3 p = position;',
        '  float w = sin(p.x * 1.5 + uTime * 1.7) * 0.045 + sin(p.z * 2.1 - uTime * 1.25) * 0.03;',
        '  p.y += w;',
        '  vWave = w;',
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);',
        '}'
      ].join('\n'),
      fragmentShader: [
        'varying vec2 vUv;',
        'varying float vWave;',
        'uniform vec3 uDeep;',
        'uniform vec3 uShallow;',
        'uniform float uTime;',
        'void main() {',
        '  float band = smoothstep(-0.02, 0.045, vWave);',
        '  vec3 col = mix(uDeep, uShallow, band);',
        '  float spark = smoothstep(0.965, 1.0, sin(vUv.x * 90.0 + uTime * 2.4));',
        '  col += spark * 0.1;',
        '  gl_FragColor = vec4(col, 1.0);',
        '}'
      ].join('\n')
    });
    var mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = false;
    return mesh;
  }

  function makeFall() {
    var geo = new THREE.PlaneGeometry(2.5, 3.3, 1, 12);
    var mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0xd7f4ff) } },
      vertexShader: [
        'varying vec2 vUv;',
        'void main() {',
        '  vUv = uv;',
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '}'
      ].join('\n'),
      fragmentShader: [
        'varying vec2 vUv;',
        'uniform float uTime;',
        'uniform vec3 uColor;',
        'void main() {',
        '  float streaks = 0.55 + 0.45 * smoothstep(0.2, 0.9, 0.5 + 0.5 * sin(vUv.y * 30.0 + uTime * 6.0 + vUv.x * 6.0));',
        '  float mask = smoothstep(0.0, 0.05, vUv.y) * smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.92, vUv.x);',
        '  float alpha = streaks * mask * 0.82;',
        '  gl_FragColor = vec4(uColor, alpha);',
        '}'
      ].join('\n')
    });
    return new THREE.Mesh(geo, mat);
  }

  function makeBoat(parent, mats) {
    var g = new THREE.Group();
    var hull = solidify(box(1.15, 0.28, 0.42, mats.bus, 0, 0.16, 0, g), false);
    addOutline(hull, 1.05);
    box(0.46, 0.28, 0.32, mats.bridgeWhite, -0.1, 0.38, 0, g);
    g.position.set(2.35, 0.12, 3.55);
    parent.add(g);
    return g;
  }

  Island.prototype._buildHouses = function (g, mats) {
    var xs = [-8.15, -6.15, -4.25, 4.25, 6.2, 8.2];
    var colors = [0xf2d0c2, 0xf7e7b0, 0xd7e4c8, 0xf0c2cf, 0xc9d7f2, 0xf6d7a8];
    var floors = [2, 1, 2, 2, 1, 2];
    for (var i = 0; i < xs.length; i++) {
      var h = 1.35 + floors[i] * 0.48;
      var group = new THREE.Group();
      group.position.set(xs[i], 0, -7.55);
      var bodyMat = mats.house[i];
      var body = solidify(box(1.2, h, 1.28, bodyMat, 0, h / 2, 0, group));
      addOutline(body, 1.03);
      box(1.34, 0.14, 1.42, mats.roofSlate, 0, h + 0.08, 0, group);
      box(0.16, 0.38, 0.16, mats.roofSlate, 0.38, h + 0.32, -0.28, group);
      box(0.26, 0.48, 0.06, mats.door, 0, 0.28, 0.66, group);
      var rows = floors[i] + 1;
      for (var r = 0; r < rows; r++) {
        box(0.2, 0.26, 0.05, mats.windowWarm, -0.32, 0.72 + r * 0.5, 0.66, group);
        box(0.2, 0.26, 0.05, mats.windowWarm, 0.32, 0.72 + r * 0.5, 0.66, group);
      }
      var snow = box(1.36, 0.08, 1.44, mats.snow, 0, h + 0.2, 0, group);
      this.snowMeshes.push(snow);
      g.add(group);
      void colors;
    }
  };

  Island.prototype._buildTrees = function (g, mats) {
    var trees = [
      [-2.3, -6.15, 1.05, 0],
      [3.5, -6.5, 0.95, 1],
      [-9.15, -4.3, 1.15, 0],
      [9.05, -3.5, 1.05, 1],
      [-5.4, -4.15, 0.72, 0],
      [6.7, -7.15, 0.82, 0],
      [9.35, 0.85, 1.05, 1],
      [-9.45, 4.7, 1.0, 0],
      [-3.15, 6.9, 1.12, 0],
      [6.15, 7.25, 0.92, 1],
      [0.9, 8.15, 0.78, 0],
      [-7.2, 7.35, 0.88, 1],
      [4.5, -8.15, 0.7, 1],
      [-0.4, -8.05, 0.8, 0]
    ];
    var trunkGeo = new THREE.CylinderGeometry(0.12, 0.16, 0.7, 6);
    var puffGeo = new THREE.SphereGeometry(0.55, 8, 6);
    var coneGeo = new THREE.ConeGeometry(0.55, 1.15, 7);
    for (var i = 0; i < trees.length; i++) {
      var t = trees[i];
      var grp = new THREE.Group();
      grp.position.set(t[0], 0, t[1]);
      grp.scale.setScalar(t[2]);
      var trunk = new THREE.Mesh(trunkGeo, mats.dirt);
      trunk.position.y = 0.35;
      grp.add(trunk);
      solidify(trunk, false);
      if (t[3]) {
        var a = new THREE.Mesh(coneGeo, mats.pine);
        a.position.y = 1.05;
        var b = new THREE.Mesh(coneGeo, mats.pine);
        b.position.y = 1.55;
        b.scale.setScalar(0.75);
        grp.add(a, b);
        solidify(a, false);
        solidify(b, false);
      } else {
        var p1 = new THREE.Mesh(puffGeo, mats.leaf);
        p1.position.y = 0.95;
        var p2 = new THREE.Mesh(puffGeo, mats.leaf);
        p2.position.set(0.28, 1.15, 0.1);
        p2.scale.setScalar(0.78);
        var p3 = new THREE.Mesh(puffGeo, mats.leaf);
        p3.position.set(-0.22, 1.25, -0.08);
        p3.scale.setScalar(0.7);
        grp.add(p1, p2, p3);
      }
      var cap = new THREE.Mesh(new THREE.SphereGeometry(0.42, 7, 5), mats.snow);
      cap.position.y = t[3] ? 1.85 : 1.45;
      cap.scale.set(1, 0.45, 1);
      grp.add(cap);
      this.snowMeshes.push(cap);
      g.add(grp);
    }
  };

  Island.prototype._buildProps = function (g, mats, lights) {
    var boothGeoBody = null;
    void boothGeoBody;
    placeBooth(g, mats, -2.35, 0.85, 0.4);
    placeBooth(g, mats, 8.15, 6.15, -0.6);
    placeBench(g, mats, -1.15, 1.55, 0.8);
    placeBench(g, mats, 4.6, 6.55, -0.4);
    var lampSpots = [[-1.35, -0.35], [1.45, 0.95], [-4.4, 0.55], [5.6, 1.35], [0.35, 6.45]];
    for (var i = 0; i < lampSpots.length; i++) {
      placeLamp(g, mats, lights, lampSpots[i][0], lampSpots[i][1], i);
    }
  };

  function placeBooth(parent, mats, x, z, rot) {
    var g = new THREE.Group();
    var body = solidify(box(0.58, 1.28, 0.58, mats.phone, 0, 0.64, 0, g));
    addOutline(body, 1.04);
    box(0.66, 0.12, 0.66, mats.bus, 0, 1.34, 0, g);
    box(0.4, 0.72, 0.04, mats.windowCool, 0, 0.78, 0.3, g);
    box(0.42, 0.1, 0.04, mats.bridgeWhite, 0, 1.18, 0.3, g);
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    parent.add(g);
  }

  function placeBench(parent, mats, x, z, rot) {
    var g = new THREE.Group();
    box(0.9, 0.08, 0.32, mats.dirt, 0, 0.38, 0, g);
    box(0.9, 0.28, 0.06, mats.dirt, 0, 0.58, -0.14, g);
    box(0.06, 0.38, 0.32, mats.metal, -0.38, 0.2, 0, g);
    box(0.06, 0.38, 0.32, mats.metal, 0.38, 0.2, 0, g);
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    parent.add(g);
  }

  function placeLamp(parent, mats, lights, x, z) {
    var g = new THREE.Group();
    cylBetween(g, 0, 0, 0, 0, 1.35, 0, 0.045, mats.metal, 6);
    var head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), mats.bulb);
    head.position.y = 1.48;
    g.add(head);
    box(0.22, 0.06, 0.22, mats.metal, 0, 1.62, 0, g);
    g.position.set(x, 0, z);
    parent.add(g);
    if (lights._lampsPlaced == null) lights._lampsPlaced = 0;
    if (lights._lampsPlaced < 2) {
      var lamp = new THREE.PointLight(0xffd2a0, 0, 6, 2);
      lamp.position.set(0, 1.45, 0);
      g.add(lamp);
      lights.addLamp(lamp, 8);
      lights._lampsPlaced++;
    }
  }

  Island.prototype._buildFlowers = function (g, mats) {
    var rand = mulberry32(0x0f10);
    var positions = [];
    var guard = 0;
    while (positions.length < 42 && guard < 400) {
      guard++;
      var x = (rand() * 2 - 1) * 10;
      var z = (rand() * 2 - 1) * 10;
      if (blocked(x, z)) continue;
      positions.push({ x: x, z: z, s: 0.7 + rand() * 0.6, phase: rand() * TAU, color: rand() });
    }
    var geo = new THREE.ConeGeometry(0.12, 0.28, 5);
    var mesh = new THREE.InstancedMesh(geo, mats.flower, positions.length);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    var col = new THREE.Color();
    var colors = [0xff6b8a, 0xffd166, 0xffffff, 0xc084fc];
    for (var i = 0; i < positions.length; i++) {
      col.set(colors[i % colors.length]);
      mesh.setColorAt(i, col);
    }
    mesh.instanceColor.needsUpdate = true;
    g.add(mesh);
    this.flowers = mesh;
    this.flowerData = positions;
    this._flowerDummy = new THREE.Object3D();
  };

  Island.prototype.update = function (dt, time, env) {
    var bob = Math.sin(time * 0.55) * 0.30;
    this.group.position.y = bob;
    this.group.rotation.z = Math.sin(time * 0.55) * 0.012;
    this.group.rotation.x = Math.cos(time * 0.47) * 0.008;

    this.mats.grass.color.copy(env.grass);
    this.mats.rock.color.copy(env.rock);
    this.mats.leaf.color.copy(env.leaf);
    this.mats.pine.color.copy(env.pine);
    this.mats.dirt.color.copy(env.dirt);

    var u = this.water.material.uniforms;
    u.uTime.value = time;
    u.uDeep.value.copy(env.waterD);
    u.uShallow.value.copy(env.waterS);
    for (var i = 0; i < this.falls.length; i++) {
      this.falls[i].material.uniforms.uTime.value = time * (1 + i * 0.35);
    }

    this.boat.position.x = 2.35 + Math.sin(time * 0.28) * 1.15;
    this.boat.position.y = 0.12 + Math.sin(time * 1.5) * 0.035;
    this.boat.rotation.z = Math.sin(time * 1.5) * 0.06;
    this.boat.rotation.y = Math.cos(time * 0.28) >= 0 ? 0 : PI;

    var snow = env.snow;
    this.mats.snow.opacity = 0.2 + snow * 0.75;
    var showSnow = snow > 0.04;
    for (var s = 0; s < this.snowMeshes.length; s++) this.snowMeshes[s].visible = showSnow;

    var data = this.flowerData;
    var dummy = this._flowerDummy;
    var showFlower = env.flower > 0.04;
    this.flowers.count = showFlower ? data.length : 0;
    if (showFlower) {
      for (var f = 0; f < data.length; f++) {
        var fl = data[f];
        dummy.position.set(fl.x, 0.12, fl.z);
        dummy.rotation.y = fl.phase + Math.sin(time * 0.8 + fl.phase) * 0.15;
        dummy.scale.setScalar(fl.s * env.flower);
        dummy.updateMatrix();
        this.flowers.setMatrixAt(f, dummy.matrix);
      }
      this.flowers.instanceMatrix.needsUpdate = true;
    }

    this.bigBen.update(time, env.dayT, env.gust);
    this.eye.update(dt);
    this.bridge.update(time, env.gust);
  };

  function SkyDressing(scene, mats) {
    this.scene = scene;
    var skyGeo = new THREE.SphereGeometry(170, 24, 16);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTop: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uBottom: { value: new THREE.Color() }
      },
      vertexShader: [
        'varying vec3 vDir;',
        'void main() {',
        '  vec4 w = modelMatrix * vec4(position, 1.0);',
        '  vDir = w.xyz;',
        '  gl_Position = projectionMatrix * viewMatrix * w;',
        '}'
      ].join('\n'),
      fragmentShader: [
        'varying vec3 vDir;',
        'uniform vec3 uTop;',
        'uniform vec3 uHorizon;',
        'uniform vec3 uBottom;',
        'void main() {',
        '  float h = normalize(vDir).y;',
        // 預設相機俯視，射到穹頂的 h 大多只在 -0.2～0.15。
        // 天頂色要從地平線稍下方就開始混，否則黃昏整面都是地平線的橘色。
        '  vec3 col = mix(uHorizon, uTop, smoothstep(-0.05, 0.14, h));',
        '  col = mix(uBottom, col, smoothstep(-0.5, -0.06, h));',
        '  gl_FragColor = vec4(col, 1.0);',
        '}'
      ].join('\n')
    });
    this.sky = new THREE.Mesh(skyGeo, this.skyMat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;
    scene.add(this.sky);

    this.sun = new THREE.Group();
    var sunBall = new THREE.Mesh(new THREE.SphereGeometry(2.1, 16, 12), mats.sun);
    this.sun.add(sunBall);
    var glow = new THREE.Sprite(mats.sunGlow);
    glow.scale.set(16, 16, 1);
    this.sun.add(glow);
    scene.add(this.sun);

    this.moon = new THREE.Group();
    var moonBall = new THREE.Mesh(new THREE.SphereGeometry(1.35, 14, 12), mats.moon);
    this.moon.add(moonBall);
    var crater = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), mats.moonCrater);
    crater.position.set(0.4, 0.35, 0.95);
    this.moon.add(crater);
    var crater2 = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), mats.moonCrater);
    crater2.position.set(-0.35, -0.1, 1.05);
    this.moon.add(crater2);
    scene.add(this.moon);

    var starCount = 280;
    var starPos = new Float32Array(starCount * 3);
    var rnd = mulberry32(0x57a5);
    var n = 0;
    while (n < starCount) {
      var x = rnd() * 2 - 1;
      var y = rnd() * 2 - 1;
      var z = rnd() * 2 - 1;
      var len = Math.hypot(x, y, z);
      if (len < 0.2 || y / len < 0.15) continue;
      var r = 115;
      starPos[n * 3] = (x / len) * r;
      starPos[n * 3 + 1] = (y / len) * r;
      starPos[n * 3 + 2] = (z / len) * r;
      n++;
    }
    var starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    this.starMat = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 0.85,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      sizeAttenuation: true,
      fog: false
    });
    this.stars = new THREE.Points(starGeo, this.starMat);
    this.stars.frustumCulled = false;
    scene.add(this.stars);

    this.cloudMat = mats.cloud;
    this.clouds = [];
    var puff = new THREE.SphereGeometry(1, 8, 6);
    // 雲層軌道在相機最大半徑（58）之外，避免雲朵穿進鏡頭變成白塊。
    var layout = [
      { rad: 74, y: 16, speed: 0.012, phase: 0.2, scale: 3.4 },
      { rad: 88, y: 22, speed: 0.008, phase: 1.4, scale: 4.2 },
      { rad: 70, y: 12, speed: 0.014, phase: 2.5, scale: 2.8 },
      { rad: 96, y: 18, speed: 0.007, phase: 3.6, scale: 3.8 },
      { rad: 80, y: 11, speed: 0.01, phase: 4.4, scale: 3.1 },
      { rad: 92, y: 24, speed: 0.009, phase: 5.3, scale: 3.6 },
      { rad: 68, y: 14, speed: 0.013, phase: 0.8, scale: 2.6 }
    ];
    var offsets = [[0, 0, 0, 1], [0.9, 0.12, 0.1, 0.75], [-0.85, 0.05, -0.05, 0.7], [0.25, 0.48, 0, 0.55]];
    for (var i = 0; i < layout.length; i++) {
      var grp = new THREE.Group();
      for (var p = 0; p < offsets.length; p++) {
        var m = new THREE.Mesh(puff, this.cloudMat);
        m.position.set(offsets[p][0], offsets[p][1], offsets[p][2]);
        m.scale.setScalar(offsets[p][3]);
        grp.add(m);
      }
      grp.scale.setScalar(layout[i].scale);
      grp.userData = layout[i];
      scene.add(grp);
      this.clouds.push(grp);
    }

    this.gullMat = mats.gull;
    this.gulls = [];
    for (var gi = 0; gi < 4; gi++) {
      this.gulls.push(makeGull(mats, gi));
      scene.add(this.gulls[gi]);
    }
  }

  function makeGull(mats, index) {
    var g = new THREE.Group();
    var body = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), mats.gull);
    body.scale.set(2.15, 0.7, 0.82);
    g.add(body);
    var head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 7, 5), mats.gull);
    head.position.set(0.34, 0.07, 0);
    g.add(head);
    // 翼展沿本地 ±Z（鼻尖是 +X）。各自 clone，避免 translate 改到同一份幾何。
    var wingSrc = new THREE.BoxGeometry(0.18, 0.04, 0.92);
    var geoL = wingSrc.clone();
    geoL.translate(0, 0, 0.5);
    var geoR = wingSrc.clone();
    geoR.translate(0, 0, -0.5);
    var wl = new THREE.Mesh(geoL, mats.gull);
    wl.position.set(-0.04, 0.05, 0.1);
    wl.rotation.x = 0.22;
    var wr = new THREE.Mesh(geoR, mats.gull);
    wr.position.set(-0.04, 0.05, -0.1);
    wr.rotation.x = -0.22;
    g.add(wl, wr);
    var beak = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.22, 4), mats.beak);
    beak.rotation.z = -PI / 2;
    beak.position.set(0.5, 0.06, 0);
    g.add(beak);
    g.userData.wl = wl;
    g.userData.wr = wr;
    g.userData.phase = index * 1.4;
    g.userData.rad = 13.4 + index * 1.05;
    g.userData.speed = 0.18 + index * 0.02;
    g.scale.setScalar(2.05);
    return g;
  }

  SkyDressing.prototype.update = function (time, env, camera) {
    this.skyMat.uniforms.uTop.value.copy(env.skyTop);
    this.skyMat.uniforms.uHorizon.value.copy(env.skyHorizon);
    this.skyMat.uniforms.uBottom.value.copy(env.skyBottom);
    this.sun.position.copy(env.sunPos);
    this.moon.position.copy(env.moonPos);
    this.sun.visible = env.sunPos.y > -3;
    this.moon.visible = env.moonPos.y > -3;
    var starOp = clamp((-env.elev) * 1.4, 0, 1);
    this.starMat.opacity = starOp;
    this.stars.visible = starOp > 0.04;
    this.cloudMat.color.copy(env.cloud);
    for (var i = 0; i < this.clouds.length; i++) {
      var c = this.clouds[i];
      var d = c.userData;
      var a = time * d.speed + d.phase;
      c.position.set(Math.cos(a) * d.rad, d.y + Math.sin(time * 0.2 + d.phase) * 0.35, Math.sin(a) * d.rad);
      // 縮放時相機可能靠近軌道，太近就縮小，避免雲朵填滿畫面。
      if (camera) {
        var dx = c.position.x - camera.position.x;
        var dy = c.position.y - camera.position.y;
        var dz = c.position.z - camera.position.z;
        var dist = Math.hypot(dx, dy, dz);
        var fade = clamp((dist - 10) / 12, 0, 1);
        c.scale.setScalar(d.scale * fade);
      }
    }
    var flap = Math.sin(time * 8);
    for (var gi = 0; gi < this.gulls.length; gi++) {
      var gull = this.gulls[gi];
      var ud = gull.userData;
      var ang = time * ud.speed + ud.phase;
      gull.position.set(
        Math.cos(ang) * ud.rad,
        10.4 + Math.sin(time * 0.7 + ud.phase) * 0.45,
        Math.sin(ang) * ud.rad
      );
      gull.rotation.y = gullYaw(ang);
      gull.visible = env.bird > 0.2;
      gull.userData.wl.rotation.x = 0.22 + flap * 0.5;
      gull.userData.wr.rotation.x = -0.22 - flap * 0.5;
    }
  };

  function Ambience() {
    this.ctx = null;
    this.enabled = false;
    this.master = null;
    this.wind = null;
    this.cricket = null;
    this._birdIn = 1.2;
  }

  Ambience.prototype._ensure = function () {
    if (this.ctx) return;
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    var ctx = new Ctx();
    this.ctx = ctx;
    var master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    this.master = master;
    var len = ctx.sampleRate * 2;
    var buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = buffer.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    var src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    var low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 480;
    var wind = ctx.createGain();
    wind.gain.value = 0;
    src.connect(low);
    low.connect(wind);
    wind.connect(master);
    var src2 = ctx.createBufferSource();
    src2.buffer = buffer;
    src2.loop = true;
    var high = ctx.createBiquadFilter();
    high.type = 'highpass';
    high.frequency.value = 1800;
    var cricket = ctx.createGain();
    cricket.gain.value = 0;
    src2.connect(high);
    high.connect(cricket);
    cricket.connect(master);
    src.start();
    src2.start();
    this.wind = wind;
    this.cricket = cricket;
    this.low = low;
  };

  Ambience.prototype.toggle = function () {
    this._ensure();
    if (!this.ctx) return false;
    this.enabled = !this.enabled;
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.enabled;
  };

  Ambience.prototype._chirp = function () {
    var ctx = this.ctx;
    var o = ctx.createOscillator();
    var g = ctx.createGain();
    var f = 1200 + Math.random() * 900;
    o.type = 'sine';
    o.frequency.setValueAtTime(f, ctx.currentTime);
    o.frequency.exponentialRampToValueAtTime(f * 1.35, ctx.currentTime + 0.09);
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.035, ctx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.16);
    o.connect(g);
    g.connect(this.master);
    o.start();
    o.stop(ctx.currentTime + 0.18);
    o.onended = function () { o.disconnect(); g.disconnect(); };
  };

  Ambience.prototype.update = function (dt, env) {
    if (!this.ctx || !this.master) return;
    var now = this.ctx.currentTime;
    var master = this.enabled ? 0.9 : 0;
    this.master.gain.setTargetAtTime(master, now, 0.15);
    if (!this.enabled) return;
    this.wind.gain.setTargetAtTime(env.wind, now, 0.4);
    this.low.frequency.setTargetAtTime(env.snow > 0.5 ? 280 : 520, now, 0.5);
    var cricket = env.bird < 0.2 && env.night > 0.45 && env.leaves < 0.3 && env.snow < 0.4 ? 0.015 : 0;
    if (env.night > 0.55 && blendSafeSummer(env)) cricket = 0.02;
    this.cricket.gain.setTargetAtTime(cricket, now, 0.4);
    this._birdIn -= dt;
    if (this._birdIn <= 0) {
      this._birdIn = env.bird > 0.4 ? 0.55 + Math.random() * 0.8 : 2.4;
      if (Math.random() < env.bird * (1 - env.night)) this._chirp();
    }
  };

  function blendSafeSummer(env) {
    return env.sun > 1.4 && env.snow < 0.2 && env.leaves < 0.3;
  }

  function createMaterials() {
    var grad = makeToonGradient();
    addOutline.mat = new THREE.MeshBasicMaterial({ color: 0x1a2230, side: THREE.BackSide });
    function toon(hex, extra) {
      var params = { color: hex, gradientMap: grad };
      if (extra) {
        for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) params[k] = extra[k];
      }
      return new THREE.MeshToonMaterial(params);
    }
    var dialMap = makeClockDial();
    var flagMap = makeUnionJack();
    var soft = makeRadial([[0, 'rgba(255,255,255,0.95)'], [0.4, 'rgba(255,255,255,0.35)'], [1, 'rgba(255,255,255,0)']]);
    var sunGlowMap = makeRadial([[0, 'rgba(255,236,180,0.95)'], [0.35, 'rgba(255,190,80,0.35)'], [1, 'rgba(255,160,40,0)']]);
    var mats = {
      grass: toon(0x7ed06a),
      rock: toon(0x8d7564),
      rockDark: toon(0x5e5148),
      dirt: toon(0xb08968),
      path: toon(0xe6d3ae),
      stone: toon(0xd9d3c7),
      benStone: toon(0xe6d3a4),
      benDark: toon(0xcbb98a),
      gold: toon(0xe3b341),
      roofSlate: toon(0x3d4654),
      door: toon(0x5c3b32),
      leaf: toon(0x8ed15a),
      pine: toon(0x2f8f45),
      metal: toon(0xd5dbe3),
      eyeWhite: toon(0xf7f9fc),
      eyeRed: toon(0xd64545),
      capsule: toon(0xd7e7f5, { emissive: new THREE.Color(0xd7eaff) }),
      bridgeBlue: toon(0x1f4e9e),
      bridgeWhite: toon(0xf4f1ea),
      windowWarm: toon(0xffe1b0, { emissive: new THREE.Color(0xffc56b) }),
      windowCool: toon(0xd5e6f8, { emissive: new THREE.Color(0xcfe4ff) }),
      belfry: toon(0xffb25a, { emissive: new THREE.Color(0xffb15a) }),
      bulb: toon(0xfff1c9, { emissive: new THREE.Color(0xffe1a8) }),
      dial: toon(0xf4efe4, { map: dialMap, emissive: new THREE.Color(0xffe6b0) }),
      hand: toon(0x1b2433),
      handRed: toon(0xc0392b),
      flag: toon(0xffffff, { map: flagMap, side: THREE.DoubleSide }),
      bus: toon(0xd7263d),
      phone: toon(0xe10600),
      snow: new THREE.MeshBasicMaterial({ color: 0xf5f8fb, transparent: true, opacity: 0, depthWrite: false }),
      crystalA: toon(0x5ad1c9, { emissive: new THREE.Color(0x2a8f8a), emissiveIntensity: 0.25 }),
      crystalB: toon(0xb388eb, { emissive: new THREE.Color(0x6a4a9a), emissiveIntensity: 0.2 }),
      flower: new THREE.MeshBasicMaterial({ color: 0xffffff }),
      cloud: new THREE.MeshBasicMaterial({ color: 0xfff7ef, fog: true }),
      gull: new THREE.MeshBasicMaterial({ color: 0xfffdf8, fog: false }),
      beak: new THREE.MeshBasicMaterial({ color: 0xf2a03d, fog: false }),
      sun: new THREE.MeshBasicMaterial({ color: 0xffe08a, fog: false, toneMapped: false }),
      sunGlow: new THREE.SpriteMaterial({ map: sunGlowMap, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
      moon: new THREE.MeshBasicMaterial({ color: 0xf6f1e4, fog: false }),
      moonCrater: new THREE.MeshBasicMaterial({ color: 0xd9d3c4, fog: false }),
      dialMap: dialMap,
      soft: soft
    };
    var houseHex = [0xf2d0c2, 0xf7e7b0, 0xd7e4c8, 0xf0c2cf, 0xc9d7f2, 0xf6d7a8];
    mats.house = [];
    for (var i = 0; i < houseHex.length; i++) mats.house.push(toon(houseHex[i]));
    return mats;
  }

  var SKY_KEYS = [
    { t: 0.00, top: '#ffb89a', horizon: '#ffe0c4', bottom: '#e09078' },
    { t: 0.07, top: '#6eb6ff', horizon: '#e7f4ff', bottom: '#f0c8a8' },
    { t: 0.18, top: '#2f86ff', horizon: '#c6e6ff', bottom: '#7eafd6' },
    { t: 0.32, top: '#2a74e8', horizon: '#b9e2ff', bottom: '#6ea4d4' },
    { t: 0.42, top: '#3558b0', horizon: '#ffb15a', bottom: '#ff9a55' },
    { t: 0.50, top: '#2a1868', horizon: '#ff5a28', bottom: '#9a2430' },
    { t: 0.58, top: '#161432', horizon: '#a33a48', bottom: '#4a2040' },
    { t: 0.68, top: '#070a16', horizon: '#14182c', bottom: '#0c1020' },
    { t: 0.84, top: '#070a16', horizon: '#121628', bottom: '#0a0e1c' },
    { t: 0.92, top: '#1a2044', horizon: '#6a4068', bottom: '#3a2848' },
    { t: 0.97, top: '#e7b0b8', horizon: '#ffc2a4', bottom: '#e08880' },
    { t: 1.00, top: '#ffb89a', horizon: '#ffe0c4', bottom: '#e09078' }
  ];

  function bakeSkyKeys() {
    for (var i = 0; i < SKY_KEYS.length; i++) {
      SKY_KEYS[i].topC = new THREE.Color(SKY_KEYS[i].top);
      SKY_KEYS[i].horizonC = new THREE.Color(SKY_KEYS[i].horizon);
      SKY_KEYS[i].bottomC = new THREE.Color(SKY_KEYS[i].bottom);
    }
  }

  function sampleSky(t, top, horizon, bottom) {
    var keys = SKY_KEYS;
    var i = 0;
    for (; i < keys.length - 1; i++) if (t <= keys[i + 1].t) break;
    var a = keys[i];
    var b = keys[Math.min(i + 1, keys.length - 1)];
    var span = (b.t - a.t) || 1;
    var u = clamp((t - a.t) / span, 0, 1);
    var s = smooth(u);
    top.copy(a.topC).lerp(b.topC, s);
    horizon.copy(a.horizonC).lerp(b.horizonC, s);
    bottom.copy(a.bottomC).lerp(b.bottomC, s);
  }

  function makeEnv() {
    var keys = ['grass', 'rock', 'dirt', 'leaf', 'pine', 'sunColor', 'ambientColor', 'hemiSky', 'hemiGround', 'waterD', 'waterS', 'cloud', 'fogColor', 'skyTop', 'skyHorizon', 'skyBottom'];
    var env = { sunPos: new THREE.Vector3(), moonPos: new THREE.Vector3() };
    for (var i = 0; i < keys.length; i++) env[keys[i]] = new THREE.Color();
    return env;
  }

  var MIST_TOP = new THREE.Color('#c5d5e0');
  var MIST_HOR = new THREE.Color('#e7eef2');
  var SUMMER_TOP = new THREE.Color('#1f78ff');
  var AUTUMN_HOR = new THREE.Color('#ffb06a');
  var WINTER_TOP = new THREE.Color('#d5e2ee');
  var WINTER_HOR = new THREE.Color('#eef3f8');
  var DUSK_ORANGE = new THREE.Color('#ff7a3a');
  var NIGHT_AMBIENT = new THREE.Color('#1a2444');
  var NIGHT_GROUND = new THREE.Color('#12182a');
  var WHITE = new THREE.Color('#ffffff');
  var NIGHT_CLOUD = new THREE.Color('#2c3554');

  function App() {
    this.container = document.getElementById('app');
    this.statusEl = document.getElementById('status');
    this.statsEl = document.getElementById('stats');
    this.blurbEl = document.getElementById('blurb');
    this.phaseBtn = document.getElementById('btn-phase');
    this.soundBtn = document.getElementById('btn-sound');
    this.seasonBtns = Array.prototype.slice.call(document.querySelectorAll('#dock button[data-season]'));
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.id = 'view';
    this.renderer.domElement.setAttribute('aria-label', '浮空倫敦，拖曳以旋轉視角');
    this.container.insertBefore(this.renderer.domElement, this.container.firstChild);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0xd5e4ea, 0.02);
    this.camera = new THREE.PerspectiveCamera(43, 1, 0.2, 320);
    this.rig = new CameraRig(this.camera, this.renderer.domElement);
    this.day = new DayNightCycle();
    this.seasons = new SeasonCycle();
    this.lights = new LightBank();
    this.env = makeEnv();
    this.time = 0;
    this.running = true;
    this.last = performance.now();
    this.fps = 0;
    this._fpsFrames = 0;
    this._fpsAcc = 0;
    this._status = '';
    this._stats = '';
    this._blurb = '';

    var mats = createMaterials();
    this.mats = mats;
    this.island = new Island(this.scene, mats, this.lights);
    var leafShape = new THREE.Shape();
    var lobes = 5;
    for (var i = 0; i <= lobes * 2; i++) {
      var a = (i / (lobes * 2)) * TAU - PI / 2;
      var r = i % 2 === 0 ? 0.36 : 0.12;
      var x = Math.cos(a) * r;
      var y = Math.sin(a) * r;
      if (i === 0) leafShape.moveTo(x, y);
      else leafShape.lineTo(x, y);
    }
    this.weather = new WeatherSystem(this.scene, new THREE.ShapeGeometry(leafShape), mats.soft);
    this.sky = new SkyDressing(this.scene, mats);

    this.ambient = new THREE.AmbientLight(0xdde7f2, 0.55 * PI);
    this.scene.add(this.ambient);
    this.hemi = new THREE.HemisphereLight(0xd7ebff, 0x6d9458, 0.42 * PI);
    this.scene.add(this.hemi);
    this.sunLight = new THREE.DirectionalLight(0xfff2d4, 1.4 * PI);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    var sc = this.sunLight.shadow.camera;
    sc.left = -18; sc.right = 18; sc.top = 18; sc.bottom = -18;
    sc.near = 0.5; sc.far = 90;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.04;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
    this.moonLight = new THREE.DirectionalLight(0xb7c6ff, 0);
    this.scene.add(this.moonLight);
    this.scene.add(this.moonLight.target);
    this.fill = new THREE.DirectionalLight(0xfff4e0, 0.22 * PI);
    this.fill.position.set(10, 12, 22);
    this.scene.add(this.fill);

    this.audio = new Ambience();
    this.lights.addMat(mats.bulb, 1.4);
    this.lights.addMat(mats.windowCool, 0.7);

    var self = this;
    this._loop = function (now) { self.frame(now); };
    this._onResize = function () { self.resize(); };
    window.addEventListener('resize', this._onResize);
    if (window.ResizeObserver) {
      this._ro = new ResizeObserver(this._onResize);
      this._ro.observe(this.container);
    }
    this.container.addEventListener('pointerdown', function () { /* keep rAF alive; drag is on canvas */ });
    this._bindUI();
    this.resize();
  }

  App.prototype._bindUI = function () {
    var self = this;
    this.seasonBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        self.seasons.setSeason(btn.getAttribute('data-season'));
      });
    });
    this.phaseBtn.addEventListener('click', function () { self.day.jumpNext(); });
    this.soundBtn.addEventListener('click', function () { self._toggleSound(); });
    window.addEventListener('keydown', function (e) {
      if (e.repeat) return;
      if (e.key === '1') self.seasons.setSeason('spring');
      else if (e.key === '2') self.seasons.setSeason('summer');
      else if (e.key === '3') self.seasons.setSeason('autumn');
      else if (e.key === '4') self.seasons.setSeason('winter');
      else if (e.key === ']') self.day.jumpNext();
      else if (e.key === '[') self.day.jumpPrev();
      else if (e.key === 'm' || e.key === 'M') self._toggleSound();
      else if (e.key === 'r' || e.key === 'R') self.rig.reset();
    });
  };

  App.prototype._toggleSound = function () {
    var on = this.audio.toggle();
    this.soundBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    this.soundBtn.textContent = on ? '聲' : '靜';
    this.soundBtn.title = on ? '關閉環境音（M）' : '環境音（M）';
  };

  App.prototype.resize = function () {
    var w = this.container.clientWidth || window.innerWidth;
    var h = this.container.clientHeight || window.innerHeight;
    if (w < 2 || h < 2) return;
    this.rig.fit(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, w < 480 ? 1.25 : 1.6));
    this.renderer.setSize(w, h, false);
  };

  App.prototype.compose = function () {
    var env = this.env;
    var w = this.seasons.weights;
    var day = this.day;
    env.dayT = day.t;
    env.lights = day.lights;
    env.weights = w;
    day.sunPosition(env.sunPos);
    env.moonPos.set(-env.sunPos.x * 0.85, -env.sunPos.y * 0.85, -env.sunPos.z * 0.4);
    env.elev = env.sunPos.y / 42;
    // MathUtils.smoothstep 的參數是 (x, min, max)，不是 GLSL 的 (edge0, edge1, x)。
    var sunVis = THREE.MathUtils.smoothstep(env.elev, -0.03, 0.16);
    // 太陽在 t≈0.50 就貼到地平線。若用仰角當夜晚權重，黃昏會被算成深夜，
    // 環境光與雲色會跳過晚霞。改以時段曲線：0.42→0.60 入夜，0.86→0.98 出夜。
    var duskIn = THREE.MathUtils.smoothstep(day.t, 0.42, 0.60);
    var dawnOut = 1 - THREE.MathUtils.smoothstep(day.t, 0.86, 0.98);
    env.night = duskIn * dawnOut;
    blendColor(env.grass, 'grass', w);
    blendColor(env.rock, 'rock', w);
    blendColor(env.dirt, 'dirt', w);
    blendColor(env.leaf, 'leaf', w);
    blendColor(env.pine, 'pine', w);
    blendColor(env.sunColor, 'sunColor', w);
    blendColor(env.ambientColor, 'ambient', w);
    blendColor(env.hemiSky, 'hemiSky', w);
    blendColor(env.hemiGround, 'hemiGround', w);
    blendColor(env.waterD, 'waterD', w);
    blendColor(env.waterS, 'waterS', w);
    sampleSky(day.t, env.skyTop, env.skyHorizon, env.skyBottom);
    env.skyTop.lerp(MIST_TOP, w[0] * 0.42);
    env.skyHorizon.lerp(MIST_HOR, w[0] * 0.5);
    env.skyTop.lerp(SUMMER_TOP, w[1] * 0.32);
    env.skyHorizon.lerp(AUTUMN_HOR, w[2] * 0.38);
    env.skyTop.lerp(WINTER_TOP, w[3] * 0.4);
    env.skyHorizon.lerp(WINTER_HOR, w[3] * 0.35);
    env.fogColor.copy(env.skyHorizon);
    var nearH = 1 - THREE.MathUtils.smoothstep(Math.max(env.elev, 0), 0.0, 0.24);
    env.sunColor.lerp(DUSK_ORANGE, nearH * 0.82);
    env.sun = blendNum('sun', w) * sunVis;
    env.ambientI = blendNum('ambientI', w) * (1 - env.night * 0.5);
    env.ambientColor.lerp(NIGHT_AMBIENT, env.night * 0.72);
    env.hemiI = blendNum('hemiI', w) * (1 - env.night * 0.4);
    env.hemiGround.lerp(NIGHT_GROUND, env.night * 0.55);
    env.fog = blendNum('fog', w) * (1 + env.night * 0.28);
    env.leaves = blendNum('leaves', w);
    env.snow = blendNum('snow', w);
    env.mist = blendNum('mist', w);
    env.flower = blendNum('flower', w);
    env.wind = blendNum('wind', w) * (1 + env.night * 0.25);
    env.bird = blendNum('bird', w);
    env.gust = Math.sin(this.time * 0.7) * 0.65 + Math.sin(this.time * 0.23) * 0.4;
    env.cloud.copy(WHITE).lerp(env.skyHorizon, 0.18).lerp(NIGHT_CLOUD, env.night * env.night * 0.75);
    env.season = this.seasons.dominant();
    env.phase = day.phase();
  };

  App.prototype.applyLights = function () {
    var env = this.env;
    this.scene.fog.color.copy(env.fogColor);
    this.scene.fog.density = env.fog;
    this.scene.background = env.fogColor;
    this.sunLight.color.copy(env.sunColor);
    this.sunLight.intensity = env.sun * PI;
    this.sunLight.position.copy(env.sunPos);
    this.sunLight.target.position.set(0, 1.5, 0);
    this.moonLight.position.copy(env.moonPos);
    this.moonLight.target.position.set(0, 1.5, 0);
    var moonVis = THREE.MathUtils.smoothstep(env.moonPos.y / 40, -0.05, 0.25);
    this.moonLight.intensity = moonVis * 0.55 * PI;
    this.ambient.color.copy(env.ambientColor);
    this.ambient.intensity = env.ambientI * PI;
    this.hemi.color.copy(env.hemiSky);
    this.hemi.groundColor.copy(env.hemiGround);
    this.hemi.intensity = env.hemiI * PI;
    this.fill.intensity = 0.24 * PI * (1 - env.night * 0.35);
    this.fill.color.copy(env.sunColor);
    this.lights.apply(env.lights);
  };

  App.prototype.syncHud = function () {
    var env = this.env;
    var season = env.season;
    var label = season.label + (season.tag && this.seasons.weights[SEASONS.indexOf(season)] > 0.55 ? season.tag : '');
    var status = label + ' · ' + env.phase.label;
    if (status !== this._status) {
      this._status = status;
      this.statusEl.textContent = status;
    }
    var stats = Math.round(this.fps) + ' fps · ' + this.weather.drawn;
    if (stats !== this._stats) {
      this._stats = stats;
      this.statsEl.textContent = stats;
    }
    if (season.blurb !== this._blurb) {
      this._blurb = season.blurb;
      this.blurbEl.textContent = season.blurb;
    }
    var id = season.id;
    for (var i = 0; i < this.seasonBtns.length; i++) {
      var btn = this.seasonBtns[i];
      btn.setAttribute('aria-pressed', btn.getAttribute('data-season') === id ? 'true' : 'false');
    }
    if (this.phaseBtn.textContent !== env.phase.label) this.phaseBtn.textContent = env.phase.label;
  };

  App.prototype.frame = function (now) {
    if (!this.running) return;
    requestAnimationFrame(this._loop);
    var dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.time += dt;
    this._fpsFrames++;
    this._fpsAcc += dt;
    if (this._fpsAcc >= 0.45) {
      this.fps = this._fpsFrames / this._fpsAcc;
      this._fpsFrames = 0;
      this._fpsAcc = 0;
    }
    this.day.update(dt);
    this.seasons.update(dt);
    this.compose();
    this.applyLights();
    this.island.update(dt, this.time, this.env);
    this.weather.update(dt, this.time, this.env, this.island.group.position.y);
    this.sky.update(this.time, this.env, this.camera);
    this.rig.update(dt);
    this.audio.update(dt, this.env);
    this.syncHud();
    this.renderer.render(this.scene, this.camera);
  };

  App.prototype.start = function () {
    this.last = performance.now();
    requestAnimationFrame(this._loop);
  };

  App.prototype.getState = function () {
    return {
      t: this.day.t,
      lights: this.day.lights,
      season: this.seasons.dominant().id,
      weights: this.seasons.weights.slice(),
      theta: this.rig.theta,
      phi: this.rig.phi,
      radius: this.rig.radius,
      particles: this.weather.drawn,
      leaves: this.weather.leafDraw,
      snow: this.weather.snowDraw,
      fps: this.fps,
      islandY: this.island.group.position.y,
      sunY: this.env.sunPos.y,
      moonY: this.env.moonPos.y
    };
  };

  function showError(message) {
    var el = document.getElementById('error');
    if (!el) return;
    el.hidden = false;
    el.textContent = message;
  }

  function boot() {
    if (!window.THREE) {
      showError('無法載入 Three.js。請確認可以連上 cdn.jsdelivr.net。');
      return;
    }
    try {
      selfTestFrames();
      bakeSkyKeys();
      var app = new App();
      window.__london = {
        app: app,
        setSeason: function (id) { app.seasons.setSeason(id); },
        setTime: function (t) {
          app.day.t = ((t % 1) + 1) % 1;
          app.day.twActive = false;
        },
        getState: function () { return app.getState(); }
      };
      app.start();
    } catch (err) {
      console.error(err);
      showError(err && err.message ? err.message : String(err));
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
