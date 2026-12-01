/* ============================================================================
 * systems.js — the dynamic systems of the scene
 *
 *   MapleLeafSystem  pooled, instanced maple leaves with flutter physics
 *   Fireflies        night-only glowing motes around the island
 *   DayNightCycle    15 s key-framed day → dusk → night → dawn loop
 *   CameraRig        hand written orbit controls (drag / wheel / pinch / keys)
 *   AmbientAudio     procedural Web Audio ambience that follows the cycle
 *   PerfMonitor      frame timing + adaptive quality steps
 * ========================================================================== */
(function () {
  'use strict';

  var TI = window.TI;
  var U = TI.util, C = TI.C;

  /* ======================================================================
   *  MAPLE LEAF SYSTEM
   *
   *  · One InstancedMesh → one draw call for every leaf on screen.
   *  · All leaf state lives in pre-allocated Float32Arrays; a leaf that
   *    falls out of the world is re-seeded at the top (object pool), so the
   *    system never allocates or frees anything after construction.
   *  · Physics per leaf (see update()):
   *        vertical : constant fall speed modulated by the flutter phase,
   *                   so the leaf alternately glides and drops
   *        horizontal: a Lissajous swirl around a slowly wind-drifting centre
   *        rotation : free spin on two axes + a pendulum-like roll that is
   *                   phase-locked to the swirl (that "swinging" look)
   *        landing  : a leaf that reaches the grass lies flat for a few
   *                   seconds (a carpet builds up around the tower) and is
   *                   then returned to the pool; leaves that miss the island
   *                   keep falling into the clouds and are recycled there.
   * ==================================================================== */
  TI.MapleLeafSystem = function (opts) {
    var o = opts || {};
    this.max = o.max || 1200;
    this.count = Math.min(o.count || 420, this.max);
    this.spawnTop = 34;
    this.killY = -30;
    this.groundY = 0.35;         /* deck height in island space (land below)  */
    this.landR2 = 180;           /* r < 13.4 — always well inside the rim     */
    this.restYGrass = 0.18;      /* resting height: just clears the grass …   */
    this.restYPlaza = 0.28;      /* … and the slightly raised stone plaza     */
    this.spread = o.spread || 30;

    var geo = new THREE.PlaneGeometry(1, 1);
    this.material = TI.mat.toon({
      map: TI.tex.leaf(),
      side: THREE.DoubleSide,
      alphaTest: 0.45,          /* cut-out instead of blending: no sorting cost */
      transparent: false,
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0,
      steps: 3
    });

    this.mesh = new THREE.InstancedMesh(geo, this.material, this.max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;   /* instances move far outside the geometry bounds */
    this.mesh.count = this.count;
    this.group = this.mesh;

    /* ---- pooled state ---- */
    var n = this.max;
    this.bx = new Float32Array(n); this.by = new Float32Array(n); this.bz = new Float32Array(n);
    this.rad = new Float32Array(n);
    this.ph = new Float32Array(n); this.phS = new Float32Array(n);
    this.fall = new Float32Array(n);
    this.rx = new Float32Array(n); this.ry = new Float32Array(n);
    this.rsx = new Float32Array(n); this.rsy = new Float32Array(n);
    this.size = new Float32Array(n);
    this.rest = new Float32Array(n);   /* > 0 → lying on the ground */
    this.tilt = new Float32Array(n);

    /* scratch objects (never re-allocated) */
    this._m = new THREE.Matrix4();
    this._p = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._s = new THREE.Vector3();
    this.wind = new THREE.Vector3(0.5, 0, 0.2);

    var col = new THREE.Color(), i;
    for (i = 0; i < n; i++) {
      this.spawn(i, true);
      /* one fixed tint per pool slot → instanceColor is uploaded only once */
      col.setHex(C.leafTints[(Math.random() * C.leafTints.length) | 0]);
      col.offsetHSL(0, (Math.random() - 0.5) * 0.08, (Math.random() - 0.5) * 0.14);
      this.mesh.setColorAt(i, col);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.writeAll();
  };

  /** (re)seed one pooled leaf. `initial` spreads it over the whole column. */
  TI.MapleLeafSystem.prototype.spawn = function (i, initial) {
    var a = Math.random() * U.TAU;
    var r = 2 + Math.sqrt(Math.random()) * this.spread;
    this.bx[i] = Math.cos(a) * r;
    this.bz[i] = Math.sin(a) * r;
    this.by[i] = initial ? U.rand(this.killY, this.spawnTop)
                         : U.rand(this.spawnTop * 0.78, this.spawnTop);
    this.rad[i] = U.rand(0.25, 1.7);
    this.ph[i] = Math.random() * U.TAU;
    this.phS[i] = U.rand(0.7, 2.1);
    this.fall[i] = U.rand(1.0, 2.7);
    this.rx[i] = Math.random() * U.TAU;
    this.ry[i] = Math.random() * U.TAU;
    this.rsx[i] = U.rand(-2.2, 2.2);
    this.rsy[i] = U.rand(-2.6, 2.6);
    this.size[i] = U.rand(0.42, 0.92);
    this.rest[i] = 0;
    this.tilt[i] = U.rand(-0.3, 0.3);
  };

  /** push every pooled leaf into the instance matrix buffer (used on init) */
  TI.MapleLeafSystem.prototype.writeAll = function () {
    for (var i = 0; i < this.max; i++) this.write(i, 0);
    this.mesh.instanceMatrix.needsUpdate = true;
  };

  /** `islandY` is the current bob offset of the island, so leaves that have
      landed ride up and down together with the grass instead of sinking. */
  TI.MapleLeafSystem.prototype.write = function (i, islandY) {
    var p = this._p, q = this._q, e = this._e, s = this._s, m = this._m;
    var ph = this.ph[i], rad = this.rad[i];
    p.set(this.bx[i] + Math.cos(ph) * rad,
          this.by[i] + (this.rest[i] > 0 ? islandY : 0),
          this.bz[i] + Math.sin(ph * 0.9 + 1.1) * rad * 0.8);
    if (this.rest[i] > 0) {
      e.set(-Math.PI / 2 + this.tilt[i] * 0.3, this.ry[i], this.tilt[i]);
    } else {
      e.set(this.rx[i], this.ry[i], Math.sin(ph) * 0.6);
    }
    q.setFromEuler(e);
    s.setScalar(this.size[i]);
    m.compose(p, q, s);
    this.mesh.setMatrixAt(i, m);
  };

  TI.MapleLeafSystem.prototype.update = function (dt, elapsed, islandY) {
    /* global wind: slowly turning, so the whole swarm changes direction */
    var w = this.wind;
    w.x = 0.34 + 0.26 * Math.sin(elapsed * 0.11);
    w.z = 0.2 * Math.sin(elapsed * 0.07 + 1.7);
    var swirl = 0.013;                       /* gentle rotation around the island */
    var i, ph, glide, r2, n = this.count;
    islandY = islandY || 0;

    for (i = 0; i < n; i++) {
      /* --- leaves resting on the grass: just count down, then recycle --- */
      if (this.rest[i] > 0) {
        this.rest[i] -= dt;
        if (this.rest[i] <= 0) this.spawn(i, false);
        this.write(i, islandY);
        continue;
      }

      ph = this.ph[i] + this.phS[i] * dt;
      if (ph > U.TAU) ph -= U.TAU;
      this.ph[i] = ph;

      /* --- vertical: glide / drop alternation --- */
      glide = 1 - 0.45 * Math.sin(ph * 0.7);
      this.by[i] -= this.fall[i] * glide * dt;

      /* --- horizontal: wind + tangential swirl around the island centre --- */
      this.bx[i] += (w.x - this.bz[i] * swirl) * dt;
      this.bz[i] += (w.z + this.bx[i] * swirl) * dt;

      /* --- rotation --- */
      this.rx[i] += this.rsx[i] * dt;
      this.ry[i] += this.rsy[i] * dt;

      /* --- landing / recycling (object pool) --- */
      r2 = this.bx[i] * this.bx[i] + this.bz[i] * this.bz[i];
      /* the `> groundY - 3` band makes sure only leaves that actually cross
         the deck from above land (leaves seeded below it just keep falling) */
      if (this.by[i] <= this.groundY && this.by[i] > this.groundY - 3 && r2 < this.landR2) {
        /* reached the grass deck: lie flat for a while, then re-seed
           (r² < 40 → the leaf came down on the raised stone plaza) */
        this.by[i] = r2 < 40 ? this.restYPlaza : this.restYGrass;
        this.rest[i] = U.rand(5, 13);
      } else if (this.by[i] < this.killY || r2 > 9000) {
        /* missed the island (or drifted off): swallowed by the cloud sea */
        this.spawn(i, false);
      }
      this.write(i, islandY);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  };

  /** change how many pooled leaves are drawn & simulated */
  TI.MapleLeafSystem.prototype.setCount = function (n) {
    n = Math.max(0, Math.min(n | 0, this.max));
    var i;
    if (n > this.count) {
      /* freshly activated slots are re-seeded so they do not pop in frozen */
      for (i = this.count; i < n; i++) { this.spawn(i, true); this.write(i, 0); }
      this.mesh.instanceMatrix.needsUpdate = true;
    }
    this.count = n;
    this.mesh.count = n;
  };

  TI.MapleLeafSystem.prototype.apply = function (st) {
    /* keep the leaves readable at night with a touch of self-illumination */
    this.material.emissive.setRGB(0.26 * st.night, 0.1 * st.night, 0.05 * st.night);
    this.material.emissiveIntensity = 0.55 * st.night;
  };

  /* ======================================================================
   *  FIREFLIES — only visible at night, cheap single Points object
   * ==================================================================== */
  TI.Fireflies = function (count) {
    this.count = count || 90;
    var pos = new Float32Array(this.count * 3), i;
    this.d = [];
    for (i = 0; i < this.count; i++) {
      this.d.push({
        a: Math.random() * U.TAU,
        r: U.rand(4, 17),
        y: U.rand(0.6, 6.5),
        sp: U.rand(-0.35, 0.35),
        bob: Math.random() * U.TAU,
        bs: U.rand(0.6, 1.9)
      });
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.mat = new THREE.PointsMaterial({
      map: TI.tex.glow(), color: 0xffe9a0, size: 1.15, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.group = this.points;
  };
  TI.Fireflies.prototype.update = function (dt, elapsed) {
    if (!this.points.visible) return;
    var pos = this.points.geometry.attributes.position, i, d;
    for (i = 0; i < this.count; i++) {
      d = this.d[i];
      d.a += d.sp * dt * 0.35;
      pos.setXYZ(i,
        Math.cos(d.a) * d.r,
        d.y + Math.sin(elapsed * d.bs + d.bob) * 0.8,
        Math.sin(d.a) * d.r);
    }
    pos.needsUpdate = true;
  };
  TI.Fireflies.prototype.apply = function (st) {
    this.mat.opacity = 0.85 * st.night;
    this.points.visible = st.night > 0.05;
  };

  /* ======================================================================
   *  DAY / NIGHT CYCLE
   *
   *  phase t ∈ [0,1) advances by dt/period, so one full revolution takes
   *  `period` seconds (15 s by default):
   *
   *     t = 0.00  noon        sun at the zenith
   *     t = 0.25  sunset      sun on the horizon  → lamps fade in at ~0.21
   *     t = 0.50  midnight    moon at the zenith
   *     t = 0.75  sunrise     sun back on the horizon → lamps off by ~0.735
   *
   *  Everything visual is derived from one key-frame table (TI.SKY_KEYS):
   *  colours and scalars are interpolated between the two surrounding keys
   *  with a smoothstep ease, which makes the whole transition C¹-continuous
   *  (no visible "snap" when a key is crossed).
   * ==================================================================== */
  var COLOR_FIELDS = ['top', 'mid', 'bot', 'fog', 'sun', 'amb', 'hemiS', 'hemiG', 'cloud', 'mtn'];
  var SCALAR_FIELDS = ['sunI', 'ambI', 'hemiI', 'glow', 'star'];

  TI.DayNightCycle = function (period) {
    this.period = period || 15;          /* seconds for one full day */
    this.speed = 1;
    this.paused = false;
    this.t = 0.88;                        /* start just before sunrise-morning */

    var st = this.state = {
      t: 0, lamp: 0, night: 0, moonGlow: 0,
      sunDir: new THREE.Vector3(0, 1, 0),
      moonDir: new THREE.Vector3(0, -1, 0),
      lightDir: new THREE.Vector3(0, 1, 0),
      lightCol: new THREE.Color(0xffffff),
      lightI: 1,
      phase: 'Day', icon: '☀', clock: '12:00'
    };
    COLOR_FIELDS.forEach(function (f) {
      st[f === 'sun' ? 'sunCol' : (f === 'amb' ? 'ambCol' : f)] = new THREE.Color();
    });
    SCALAR_FIELDS.forEach(function (f) { st[f] = 0; });
    this._ca = new THREE.Color();
    this._cb = new THREE.Color();
    this._hh = -1; this._mm = -1;
    this.sample(this.t);
  };

  TI.DayNightCycle.prototype.update = function (dt) {
    if (!this.paused) this.t = U.mod1(this.t + (dt * this.speed) / this.period);
    this.sample(this.t);
    return this.state;
  };

  /** jump straight to a phase (keyboard shortcuts 1-4) */
  TI.DayNightCycle.prototype.jumpTo = function (t) {
    this.t = U.mod1(t);
    this.sample(this.t);
  };

  TI.DayNightCycle.prototype.sample = function (t) {
    var K = TI.SKY_KEYS, st = this.state, i, k0, k1, u, e, f, key, dst;

    /* ---- 1. locate the surrounding key-frames ---- */
    for (i = 0; i < K.length - 1; i++) {
      if (t >= K[i].t && t <= K[i + 1].t) break;
    }
    k0 = K[Math.min(i, K.length - 2)];
    k1 = K[Math.min(i + 1, K.length - 1)];
    u = (k1.t - k0.t) > 1e-6 ? (t - k0.t) / (k1.t - k0.t) : 0;
    e = u * u * (3 - 2 * u);                     /* smoothstep ease */

    /* ---- 2. interpolate every colour / scalar field ---- */
    for (f = 0; f < COLOR_FIELDS.length; f++) {
      key = COLOR_FIELDS[f];
      dst = st[key === 'sun' ? 'sunCol' : (key === 'amb' ? 'ambCol' : key)];
      this._ca.setHex(k0[key]);
      this._cb.setHex(k1[key]);
      dst.copy(this._ca).lerp(this._cb, e);
    }
    for (f = 0; f < SCALAR_FIELDS.length; f++) {
      key = SCALAR_FIELDS[f];
      st[key] = U.lerp(k0[key], k1[key], e);
    }

    /* ---- 3. sun & moon positions (one revolution per cycle) ---- */
    var a = t * U.TAU;
    /* the small constant +0.07 on Z tilts the orbit slightly off the Y axis so
       the directional light is never exactly parallel to the world up vector
       (that would make its shadow camera degenerate at noon / midnight) */
    st.sunDir.set(Math.sin(a) * 0.94, Math.cos(a), -Math.sin(a) * 0.34 + 0.07).normalize();
    st.moonDir.copy(st.sunDir).multiplyScalar(-1);

    /* ---- 4. the main directional light tracks whichever body is up ---- */
    var up = st.sunDir.y > 0;
    st.lightDir.copy(up ? st.sunDir : st.moonDir);
    st.lightCol.copy(st.sunCol);
    /* dim the light while the source hugs the horizon: that removes the pop
       that would otherwise appear when sun and moon swap over */
    var fade = U.smoothstep(0.0, 0.14, Math.abs(st.sunDir.y));
    st.lightI = st.sunI * (0.34 + 0.66 * fade);

    /* ---- 5. lamp control (key algorithm: 燈光自動開關) ----
       Lights fade IN as dusk starts (t≈0.21, sun still just above the
       horizon) and are completely OFF again shortly before sunrise
       (t≈0.735), i.e. "before dawn" as required.                        */
    var lamp;
    if (t < 0.205) lamp = 0;
    else if (t < 0.30) lamp = U.smoothstep(0.205, 0.29, t);
    else if (t < 0.66) lamp = 1;
    else if (t < 0.74) lamp = 1 - U.smoothstep(0.66, 0.735, t);
    else lamp = 0;
    st.lamp = lamp;

    /* ---- 6. derived helpers ---- */
    st.night = U.clamp(-st.sunDir.y * 2.4, 0, 1);         /* stars/fireflies mix */
    st.moonGlow = U.smoothstep(-0.06, 0.3, st.moonDir.y) * (0.25 + 0.75 * st.night);
    st.t = t;

    /* ---- 7. HUD clock + phase label (t=0 is noon) ----
       The string is only rebuilt when the displayed minute changes, so the
       per-frame path stays allocation free. */
    var hours = U.mod1(t + 0.5) * 24;                      /* 0.5 → 00:00 */
    var hh = Math.floor(hours), mm = Math.floor((hours - hh) * 60);
    if (hh !== this._hh || mm !== this._mm) {
      this._hh = hh; this._mm = mm;
      st.clock = (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
    }

    if (t < 0.16 || t >= 0.90) { st.phase = 'Day 白天'; st.icon = '☀'; }
    else if (t < 0.235) { st.phase = 'Golden 金光'; st.icon = '🌤'; }
    else if (t < 0.34) { st.phase = 'Dusk 黃昏'; st.icon = '🌇'; }
    else if (t < 0.44) { st.phase = 'Twilight 暮色'; st.icon = '🌆'; }
    else if (t < 0.66) { st.phase = 'Night 夜晚'; st.icon = '🌙'; }
    else if (t < 0.78) { st.phase = 'Dawn 黎明'; st.icon = '🌄'; }
    else { st.phase = 'Morning 早晨'; st.icon = '🌅'; }

    return st;
  };

  /* ======================================================================
   *  CAMERA RIG — orbit controls written from scratch
   *
   *  Pointer Events are used so mouse, pen and touch share one code path.
   *  Horizontal drag → azimuth, vertical drag → polar (clamped so the camera
   *  can never dive under the island). Releasing keeps the last angular
   *  velocity and decays it exponentially (inertia); after a few idle seconds
   *  a slow auto-orbit fades back in. The rig only ever writes
   *  camera.position / quaternion, so the render loop is never blocked.
   * ==================================================================== */
  TI.CameraRig = function (camera, el, opts) {
    var o = opts || {};
    this.camera = camera;
    this.el = el;
    this.target = new THREE.Vector3(0, o.targetY || 6.2, 0);

    this.az = o.az !== undefined ? o.az : Math.PI * 0.22;
    this.pol = o.pol !== undefined ? o.pol : 1.16;
    this.home = { az: this.az, pol: this.pol, zoom: 1 };

    this.azVel = 0; this.polVel = 0;
    this.zoom = 1; this.zoomTarget = 1;
    this.minZoom = 0.52; this.maxZoom = 1.85;
    this.baseDistance = 62;                /* recomputed by App.resize() */
    this.polMin = 0.17; this.polMax = 1.45;
    this.autoSpeed = o.autoSpeed || 0.05;
    this.idle = 10;
    this.dragging = false;

    this._pointers = new Map();
    this._last = { x: 0, y: 0 };
    this._pinch = 0;
    this._bind();
  };

  TI.CameraRig.prototype._bind = function () {
    var self = this, el = this.el;

    function size() { return Math.max(240, Math.min(el.clientWidth, el.clientHeight * 1.6)); }

    this._onDown = function (e) {
      self._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (self._pointers.size === 1) {
        self.dragging = true;
        self.idle = 0;
        self.azVel = self.polVel = 0;
        self._last.x = e.clientX; self._last.y = e.clientY;
        el.classList.add('dragging');
      } else if (self._pointers.size === 2) {
        self._pinch = self._pinchDist();
      }
      if (e.target === el && e.pointerType !== 'mouse') e.preventDefault();
    };

    this._onMove = function (e) {
      if (!self._pointers.has(e.pointerId)) return;
      self._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      self.idle = 0;

      if (self._pointers.size >= 2) {           /* pinch to zoom */
        var d = self._pinchDist();
        if (self._pinch > 0 && d > 0) {
          self.zoomTarget = U.clamp(self.zoomTarget * (self._pinch / d), self.minZoom, self.maxZoom);
        }
        self._pinch = d;
        return;
      }
      if (!self.dragging) return;

      var dx = e.clientX - self._last.x;
      var dy = e.clientY - self._last.y;
      self._last.x = e.clientX; self._last.y = e.clientY;

      var k = 3.2 / size();
      var dAz = -dx * k;
      var dPol = -dy * k * 0.62;
      self.az += dAz;
      self.pol = U.clamp(self.pol + dPol, self.polMin, self.polMax);
      /* remember the motion for the release inertia */
      self.azVel = dAz * 12;
      self.polVel = dPol * 12;
    };

    this._onUp = function (e) {
      self._pointers.delete(e.pointerId);
      if (self._pointers.size === 0) {
        self.dragging = false;
        el.classList.remove('dragging');
      }
      self._pinch = 0;
    };

    this._onWheel = function (e) {
      e.preventDefault();
      self.idle = 0;
      var f = Math.pow(1.0012, e.deltaY * (e.deltaMode === 1 ? 16 : 1));
      self.zoomTarget = U.clamp(self.zoomTarget * f, self.minZoom, self.maxZoom);
    };

    this._onDbl = function () { self.reset(); };

    el.addEventListener('pointerdown', this._onDown);
    window.addEventListener('pointermove', this._onMove, { passive: true });
    window.addEventListener('pointerup', this._onUp);
    window.addEventListener('pointercancel', this._onUp);
    el.addEventListener('wheel', this._onWheel, { passive: false });
    el.addEventListener('dblclick', this._onDbl);
    el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  };

  TI.CameraRig.prototype._pinchDist = function () {
    var a = null, b = null;
    this._pointers.forEach(function (p) { if (!a) a = p; else if (!b) b = p; });
    if (!a || !b) return 0;
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  /** keyboard / button nudge */
  TI.CameraRig.prototype.nudge = function (dAz, dPol) {
    this.idle = 0;
    this.az += dAz;
    this.pol = U.clamp(this.pol + dPol, this.polMin, this.polMax);
  };
  TI.CameraRig.prototype.zoomBy = function (f) {
    this.idle = 0;
    this.zoomTarget = U.clamp(this.zoomTarget * f, this.minZoom, this.maxZoom);
  };
  TI.CameraRig.prototype.reset = function () {
    this.az = this.home.az;
    this.pol = this.home.pol;
    this.zoomTarget = this.home.zoom;
    this.azVel = this.polVel = 0;
    this.idle = 0;
  };

  TI.CameraRig.prototype.update = function (dt) {
    this.idle += dt;

    if (!this.dragging) {
      /* inertia from the last drag, exponentially damped */
      this.az += this.azVel * dt;
      this.pol = U.clamp(this.pol + this.polVel * dt, this.polMin, this.polMax);
      var decay = Math.exp(-dt * 4.2);
      this.azVel *= decay;
      this.polVel *= decay;
      /* idle auto-orbit, faded in so it never starts with a jerk */
      this.az += this.autoSpeed * U.smoothstep(2.5, 5.5, this.idle) * dt;
    }

    /* smooth zoom */
    this.zoom += (this.zoomTarget - this.zoom) * Math.min(1, dt * 7);

    var d = this.baseDistance * this.zoom;
    var sp = Math.sin(this.pol), cp = Math.cos(this.pol);
    this.camera.position.set(
      this.target.x + d * sp * Math.sin(this.az),
      this.target.y + d * cp,
      this.target.z + d * sp * Math.cos(this.az)
    );
    this.camera.lookAt(this.target);
  };

  TI.CameraRig.prototype.dispose = function () {
    this.el.removeEventListener('pointerdown', this._onDown);
    window.removeEventListener('pointermove', this._onMove);
    window.removeEventListener('pointerup', this._onUp);
    window.removeEventListener('pointercancel', this._onUp);
    this.el.removeEventListener('wheel', this._onWheel);
    this.el.removeEventListener('dblclick', this._onDbl);
  };

  /* ======================================================================
   *  AMBIENT AUDIO (bonus) — everything is synthesised, no audio files.
   *  Day  : soft wind + occasional bird chirps
   *  Dusk : a single temple bell when the lanterns light up
   *  Night: crickets + a rare owl call
   * ==================================================================== */
  TI.AmbientAudio = function () {
    this.enabled = false;
    this.ready = false;
    this.ctx = null;
    this.birdTimer = 2;
    this.cricketTimer = 0;
    this.owlTimer = 9;
    this.lastLamp = 0;
  };

  TI.AmbientAudio.prototype._build = function () {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    var ctx = new AC();
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(ctx.destination);

    /* ---- wind: looping white noise through a slowly swept low-pass ---- */
    var len = Math.floor(ctx.sampleRate * 2), buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = buf.getChannelData(0), i, last = 0;
    for (i = 0; i < len; i++) {
      /* brown-ish noise sounds much more like wind than white noise */
      last = (last + (Math.random() * 2 - 1) * 0.08) * 0.985;
      data[i] = last;
    }
    this.noiseBuf = buf;

    var src = ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 520;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 2.4;
    src.connect(this.windFilter).connect(this.windGain).connect(this.master);
    src.start();
    this.windSrc = src;

    /* gust LFO modulating the filter cut-off */
    var lfo = ctx.createOscillator(), lg = ctx.createGain();
    lfo.frequency.value = 0.07; lg.gain.value = 240;
    lfo.connect(lg).connect(this.windFilter.frequency);
    lfo.start();

    /* ---- cricket voice: a band-passed tone with a fast tremolo ---- */
    this.cricketGain = ctx.createGain();
    this.cricketGain.gain.value = 0;
    var bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 4600; bp.Q.value = 9;
    var osc = ctx.createOscillator();
    osc.type = 'triangle'; osc.frequency.value = 4600;
    var trem = ctx.createGain();
    trem.gain.value = 0;
    var tlfo = ctx.createOscillator(), tlg = ctx.createGain();
    tlfo.type = 'square'; tlfo.frequency.value = 34; tlg.gain.value = 0.5;
    tlfo.connect(tlg).connect(trem.gain);
    osc.connect(trem).connect(bp).connect(this.cricketGain).connect(this.master);
    osc.start(); tlfo.start();

    this.ready = true;
    return true;
  };

  /** short pitched blip used for birds and owls */
  TI.AmbientAudio.prototype._note = function (f0, f1, dur, vol, type, delay) {
    var ctx = this.ctx, t0 = ctx.currentTime + (delay || 0);
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(f0, t0);
    o.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + dur * 0.18);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(this.master);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  };

  /** temple bell: three inharmonic partials with a long decay */
  TI.AmbientAudio.prototype._bell = function () {
    var ctx = this.ctx, t0 = ctx.currentTime, base = 196;
    [[1, 0.5], [2.74, 0.26], [5.42, 0.12], [8.1, 0.05]].forEach(function (p) {
      var o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = base * p[0];
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(p[1] * 0.5, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 4.2);
      o.connect(g).connect(this.master);
      o.start(t0);
      o.stop(t0 + 4.4);
    }, this);
  };

  TI.AmbientAudio.prototype.toggle = function () {
    if (!this.ready && !this._build()) return false;
    this.enabled = !this.enabled;
    if (this.enabled && this.ctx.state === 'suspended') this.ctx.resume();
    var now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(this.enabled ? 0.5 : 0.0, now, 0.4);
    return this.enabled;
  };

  TI.AmbientAudio.prototype.update = function (dt, st) {
    if (!this.enabled || !this.ready) { this.lastLamp = st.lamp; return; }
    var day = 1 - st.night;

    /* wind brightness follows daylight a little */
    this.windGain.gain.value = 0.9 + 0.9 * day;

    /* crickets swell in at night */
    this.cricketGain.gain.value = 0.085 * st.night;

    /* birds during the day */
    this.birdTimer -= dt;
    if (this.birdTimer <= 0) {
      this.birdTimer = U.rand(0.8, 3.2) / Math.max(0.15, day);
      if (day > 0.35) {
        var f = U.rand(1900, 3100), n = U.randInt(2, 3), i;
        for (i = 0; i < n; i++) {
          this._note(f * U.rand(0.92, 1.12), f * U.rand(1.05, 1.4),
                     0.085, 0.05 * day, 'sine', i * 0.12);
        }
      }
    }

    /* an owl now and then after dark */
    this.owlTimer -= dt;
    if (this.owlTimer <= 0) {
      this.owlTimer = U.rand(7, 16);
      if (st.night > 0.6) {
        this._note(430, 390, 0.42, 0.05, 'sine', 0);
        this._note(410, 370, 0.5, 0.04, 'sine', 0.55);
      }
    }

    /* one temple bell exactly when the lanterns switch on */
    if (this.lastLamp < 0.5 && st.lamp >= 0.5) this._bell();
    this.lastLamp = st.lamp;
  };

  TI.AmbientAudio.prototype.setSuspended = function (s) {
    if (!this.ready) return;
    if (s && this.ctx.state === 'running') this.ctx.suspend();
    else if (!s && this.enabled && this.ctx.state === 'suspended') this.ctx.resume();
  };

  /* ======================================================================
   *  PERF MONITOR — rolling FPS plus a simple adaptive-quality ladder
   * ==================================================================== */
  TI.PerfMonitor = function () {
    this.fps = 60;
    this._frames = 0;
    this._acc = 0;
    this._slow = 0;
    this._fast = 0;
    this.level = 0;          /* 0 = best … 3 = most reduced */
    this.maxLevel = 3;
  };
  /** returns -1 (degrade), +1 (restore) or 0 (keep) once per half second */
  TI.PerfMonitor.prototype.update = function (dt) {
    this._frames++;
    this._acc += dt;
    if (this._acc < 0.5) return 0;
    this.fps = this._frames / this._acc;
    this._frames = 0;
    this._acc = 0;

    if (this.fps < 40) {
      this._slow++; this._fast = 0;
    } else if (this.fps > 56) {
      this._fast++; this._slow = 0;
    } else {
      this._slow = 0; this._fast = 0;
    }

    if (this._slow >= 3 && this.level < this.maxLevel) { this._slow = 0; this.level++; return -1; }
    if (this._fast >= 10 && this.level > 0) { this._fast = 0; this.level--; return 1; }
    return 0;
  };
})();
