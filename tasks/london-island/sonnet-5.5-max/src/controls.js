/* ==========================================================================
 * controls.js — CameraRig: a small self-written orbit controller
 *
 *   drag left/right  -> orbit around the island (azimuth) with inertia
 *   drag up/down     -> tilt (elevation, clamped)
 *   wheel / pinch    -> zoom (clamped); in an iframe only Ctrl/⌘+wheel zooms so the host page still scrolls
 *   arrow keys       -> orbit / tilt,  + / - zoom,  R reset
 *   idle 5 s         -> slow auto-rotate (stops the instant you touch it)
 *
 * The render loop never pauses while dragging – the controller only changes
 * the camera pose, everything else keeps animating.
 * ========================================================================== */
(function (root) {
  'use strict';
  const NS = root.LondonIsland;
  const THREE = root.THREE;
  const { clamp } = NS.core;

  class CameraRig {
    /**
     * @param {THREE.PerspectiveCamera} camera
     * @param {HTMLElement} dom element that receives the pointer events (the canvas)
     */
    constructor(camera, dom) {
      this.camera = camera;
      this.dom = dom;
      this.target = new THREE.Vector3(0, 0.4, 0);      // vertical centre of "rock tip (-14.4) .. spire (+14.7)"
      this.defaults = { az: 0, el: 0.2, zoom: 1 };
      this.az = this.defaults.az; this.el = this.defaults.el; this.zoom = this.defaults.zoom;     // target state
      this.azS = this.az; this.elS = this.el; this.zoomS = this.zoom;                              // smoothed state
      this.azVel = 0;                                  // inertia (rad/s)
      this.fit = 40;                                   // distance that frames the island for the current aspect
      this.minEl = 0.04; this.maxEl = 1.2;
      this.minZoom = 0.6; this.maxZoom = 1.7;
      this.autoRotate = true;
      this.autoSpeed = 0.032;                          // rad/s (~3 min per lap)
      this.idle = 0;
      this.dragging = false;
      this.pointers = new Map();
      this.pinchDist = 0;
      this.lastMove = 0;
      this.embedded = (function () { try { return root.self !== root.top; } catch (e) { return true; } })();
      this._samples = [];                              // recent (time, dAz) for the release velocity
      this._bind();
      this.apply();
    }

    /** Compute the distance that keeps the whole island (and Big Ben) inside the frame. */
    setAspect(aspect, compact) {
      const vfov = this.camera.fov * Math.PI / 180;
      const dV = 16.2 / Math.tan(vfov / 2);                         // vertical: tip of the rock .. top of the spire (+margin)
      const dH = 19.5 / (Math.max(aspect, 0.2) * Math.tan(vfov / 2));  // horizontal: island radius (~17.5) + a little margin
      this.fit = Math.max(dV, dH) * (compact ? 0.96 : 1.0);
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }

    get distance() { return this.fit * this.zoomS; }

    reset() {
      // unwrap whole turns from BOTH the target and the smoothed angle so the camera takes the shortest way home
      const turns = Math.round((this.azS - this.defaults.az) / (Math.PI * 2)) * Math.PI * 2;
      this.az -= turns; this.azS -= turns;
      this.az = this.defaults.az;
      this.el = this.defaults.el; this.zoom = this.defaults.zoom; this.azVel = 0; this.idle = 0;
    }

    rotateBy(d) { this.az += d; this.idle = 0; }
    tiltBy(d) { this.el = clamp(this.el + d, this.minEl, this.maxEl); this.idle = 0; }
    zoomBy(f) { this.zoom = clamp(this.zoom * f, this.minZoom, this.maxZoom); this.idle = 0; }

    /* ------------------------------------------------------------- events */
    _bind() {
      const d = this.dom;
      d.style.touchAction = 'none';
      d.style.cursor = 'grab';
      this._down = (e) => {
        if (e.button !== undefined && e.button > 1) return;
        try { d.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events */ }
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        this.dragging = true; this.idle = 0; this.azVel = 0; this._samples.length = 0;
        d.style.cursor = 'grabbing';
        if (this.pointers.size === 2) this.pinchDist = this._pinch();
      };
      this._move = (e) => {
        const p = this.pointers.get(e.pointerId);
        if (!p) return;
        const dx = e.clientX - p.x, dy = e.clientY - p.y;
        p.x = e.clientX; p.y = e.clientY;
        this.idle = 0;
        if (this.pointers.size >= 2) {                        // pinch zoom
          const nd = this._pinch();
          if (this.pinchDist > 0 && nd > 0) this.zoomBy(this.pinchDist / nd);
          this.pinchDist = nd;
          return;
        }
        const h = Math.max(this.dom.clientHeight, 200);
        const kAz = (Math.PI * 1.35) / Math.max(this.dom.clientWidth, 240);   // full width ~ 243 degrees
        const dAz = -dx * kAz;
        this.az += dAz;
        this.el = clamp(this.el + dy * (Math.PI * 0.55 / h), this.minEl, this.maxEl);
        const now = performance.now();
        this._samples.push([now, dAz]);
        while (this._samples.length && now - this._samples[0][0] > 120) this._samples.shift();
      };
      this._up = (e) => {
        if (!this.pointers.has(e.pointerId)) return;
        this.pointers.delete(e.pointerId);
        try { d.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        if (this.pointers.size === 0) {
          this.dragging = false;
          d.style.cursor = 'grab';
          // release velocity from the last ~120 ms of motion => momentum
          const now = performance.now(), s = this._samples;
          let sum = 0, t0 = now;
          for (let i = 0; i < s.length; i++) { if (now - s[i][0] <= 120) { sum += s[i][1]; t0 = Math.min(t0, s[i][0]); } }
          this.azVel = s.length ? clamp(sum / Math.max((now - t0) / 1000, 0.016), -3.5, 3.5) : 0;
          if (now - this.lastMove > 160) this.azVel = 0;
        } else if (this.pointers.size === 1) this.pinchDist = 0;
      };
      this._wheel = (e) => {
        if (this.embedded && !(e.ctrlKey || e.metaKey)) return;   // let the host page scroll
        e.preventDefault();
        this.zoomBy(Math.exp(e.deltaY * 0.0012));
      };
      this._key = (e) => {
        if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
        switch (e.key) {
          case 'ArrowLeft': this.rotateBy(0.12); e.preventDefault(); break;
          case 'ArrowRight': this.rotateBy(-0.12); e.preventDefault(); break;
          case 'ArrowUp': this.tiltBy(0.05); e.preventDefault(); break;
          case 'ArrowDown': this.tiltBy(-0.05); e.preventDefault(); break;
          case '+': case '=': this.zoomBy(0.92); break;
          case '-': case '_': this.zoomBy(1.08); break;
          case 'r': case 'R': this.reset(); break;
          default: break;
        }
      };
      d.addEventListener('pointerdown', this._down);
      d.addEventListener('pointermove', (e) => { this.lastMove = performance.now(); this._move(e); });
      d.addEventListener('pointerup', this._up);
      d.addEventListener('pointercancel', this._up);
      d.addEventListener('wheel', this._wheel, { passive: false });
      d.addEventListener('dblclick', () => this.reset());
      root.addEventListener('keydown', this._key);
    }

    _pinch() {
      const pts = Array.from(this.pointers.values());
      if (pts.length < 2) return 0;
      return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }

    /* ------------------------------------------------------------- update */
    update(dt) {
      if (!this.dragging) {
        // inertia (exponential decay) + idle auto-rotate
        if (Math.abs(this.azVel) > 1e-4) { this.az += this.azVel * dt; this.azVel *= Math.exp(-dt * 2.6); }
        this.idle += dt;
        if (this.autoRotate && this.idle > 5) this.az += this.autoSpeed * dt * clamp((this.idle - 5) / 2, 0, 1);
      }
      // critically-damped-ish follow => buttery motion, no jitter from coarse pointer events
      const k = 1 - Math.exp(-dt * 13);
      this.azS += (this.az - this.azS) * k;
      this.elS += (this.el - this.elS) * k;
      this.zoomS += (this.zoom - this.zoomS) * (1 - Math.exp(-dt * 9));
      this.apply();
    }

    /** Spherical -> Cartesian orbit pose around the target. */
    apply() {
      const d = this.distance, ce = Math.cos(this.elS);
      this.camera.position.set(
        this.target.x + d * ce * Math.sin(this.azS),
        this.target.y + d * Math.sin(this.elS),
        this.target.z + d * ce * Math.cos(this.azS)
      );
      this.camera.lookAt(this.target);
    }
  }

  NS.CameraRig = CameraRig;
})(typeof window !== 'undefined' ? window : globalThis);
