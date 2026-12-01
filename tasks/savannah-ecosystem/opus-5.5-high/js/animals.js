/* =====================================================================
 * animals.js — Animal base class, Lion / Elephant / Leopard and the
 * group controllers LionPride and ElephantHerd.
 *
 * Coordinates: every animal is drawn in LOCAL UNITS with its feet at
 * (0,0) facing +x, then scaled by `scale = world.unit * depthScale(d) *
 * size`, so the same art works from a 320×200 preview to 4K.
 *
 * Movement: all animals travel left → right. When an animal / whole
 * group has fully left the right edge it is shifted to just beyond the
 * left edge (seamless loop). Weather/season changes only modulate
 * multipliers (speed, spacing, action frequency) — positions are never
 * reset.
 * ===================================================================== */
(function () {
  'use strict';
  const SV = window.SV;
  const U = SV.util;
  const PT = SV.PT;
  const TAU = U.TAU, PI = Math.PI;

  const MOOD_ICONS = {
    calm: '😌', happy: '😊', sleepy: '😴', scared: '😨', cold: '🥶', hot: '🥵', wet: '💦',
    thirsty: '💧', grazing: '🌿', perched: '🌳', hunting: '🎯', dash: '💨', vocal: '📣', alert: '👀',
  };

  /** ellipse as an independent sub-path (avoids connector lines). */
  function ell(ctx, cx, cy, rx, ry, rot) {
    rot = rot || 0;
    ctx.moveTo(cx + rx * Math.cos(rot), cy + rx * Math.sin(rot));
    ctx.ellipse(cx, cy, rx, ry, rot, 0, TAU);
  }
  function bez(c, t, i) { // cubic bezier coordinate i (0=x,1=y) of 8-number array c
    const mt = 1 - t;
    return mt * mt * mt * c[i] + 3 * mt * mt * t * c[2 + i] + 3 * mt * t * t * c[4 + i] + t * t * t * c[6 + i];
  }

  /* =================================================================
   * Base class
   * ================================================================= */
  class Animal {
    constructor(kind, name, size) {
      this.kind = kind;
      this.name = name;
      this.size = size;
      this.x = 0; this.y = 0; this.d = 0.5; this.liftU = 0; this.rot = 0;
      this.scale = 1;
      this.v = 0; this.vx = 0;
      this.phase = Math.random() * TAU;
      this.moving = 0;
      this.stride = 10;
      this.fear = 0; this.startle = 0; this.dodge = 0; this.tSide = 1; this.tornadoFear = 0;
      this.mood = 'calm';
      this.status = '';
      this.seed = Math.random() * 1000;
      this.breathT = U.rand(0.5, 3);
      this.dustT = Math.random();
      this.len = 100; this.tall = 60;
      this.bx0 = -50; this.bx1 = 50; this.ybot = 0; // local-unit art extents
      this.hx = 50; this.hy = -55; // head position, local units (updated per pose)
      this.bounds = { x0: 0, x1: 0, y0: 0, y1: 0 };
    }
    get sortY() { return this.y; }
    get lift() { return this.liftU * this.scale; }

    place(world) {
      this.y = world.groundYAt(this.d);
      this.scale = world.unit * world.depthScale(this.d) * this.size;
    }

    /** Gait phase driven by actual ground speed so feet never "skate":
     *  one stance half-cycle (π) moves the foot 2·stride back, therefore
     *  dφ/dt = v·π / (2·stride·scale). */
    advanceGait(dt, pxSpeed) {
      const s = Math.max(1e-3, this.scale);
      this.phase += (pxSpeed * PI) / (2 * this.stride * s) * dt;
      if (this.phase > 2000) this.phase -= TAU * 300; // keep float precision in long sessions
      this.moving = U.damp(this.moving, pxSpeed > 0.8 * s ? 1 : 0, 5, dt);
    }

    /** Forward-only follow controller (feed-forward + proportional).
     *  Animals never walk backwards: if ahead of their slot they slow
     *  down and let the group catch up. */
    follow(dt, targetX, feed, maxV) {
      const err = targetX - this.x;
      const want = U.clamp(feed + err * 0.8, 0, maxV);
      this.v = U.damp(this.v, want, 3, dt);
      this.x += this.v * dt;
      this.vx = this.v;
      this.advanceGait(dt, this.v);
    }

    teleport(dx) { this.x += dx; }

    /** World-space AABB of the art (local box [bx0,bx1]×[-tall,ybot]),
     *  rotated for climbing leopards. Used by the lightning safe-zone. */
    updateBounds() {
      const s = this.scale, b = this.bounds;
      const c = Math.cos(this.rot), sn = Math.sin(this.rot);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let k = 0; k < 4; k++) {
        const lx = k & 1 ? this.bx1 : this.bx0;
        const ly = k & 2 ? this.ybot : -this.tall;
        const rx = (lx * c - ly * sn) * s, ry = (lx * sn + ly * c) * s;
        if (rx < minX) minX = rx; if (rx > maxX) maxX = rx;
        if (ry < minY) minY = ry; if (ry > maxY) maxY = ry;
      }
      const oy = this.y - this.lift;
      b.x0 = this.x + minX; b.x1 = this.x + maxX;
      b.y0 = oy + minY; b.y1 = oy + maxY;
    }

    senseHazards(dt, world) {
      let f = 0;
      const T = world.tornado;
      if (T && T.active && T.strength > 0.1) {
        const dx = this.x - T.x, dy = (this.y - T.y) * 2;
        const dist = Math.hypot(dx, dy), R = 250 * world.unit;
        if (dist < R) f = (1 - dist / R) * T.strength;
        this.tSide = this.y >= T.y ? 1 : -1;
      }
      this.tornadoFear = f;
      this.startle = Math.max(0, this.startle - dt * 0.45);
      this.fear = U.damp(this.fear, Math.min(1, Math.max(f * 1.4, this.startle)), 4, dt);
      const dodgeT = f > 0.05 ? this.tSide * 0.3 * Math.min(1, f * 2) : 0;
      this.dodge = U.damp(this.dodge, dodgeT, 1.2, dt);
    }

    headWorld() {
      return { x: this.x + this.hx * this.scale, y: this.y - this.lift + this.hy * this.scale };
    }

    /** Ambient particles: breath vapour in the cold, dust from footsteps
     *  in the dry season. */
    ambient(dt, world, env, ps) {
      const s = this.scale;
      if (env.cold > 0.3) {
        this.breathT -= dt;
        if (this.breathT <= 0) {
          this.breathT = U.rand(1.3, 2.6);
          const c = Math.cos(this.rot), sn = Math.sin(this.rot);
          const lx = this.hx + 12, ly = this.hy + 4;
          const p = ps.spawn(PT.BREATH, 'snow', this.x + (lx * c - ly * sn) * s, this.y - this.lift + (lx * sn + ly * c) * s);
          if (p) {
            p.vx = (10 + this.vx * 0.3) * world.unit; p.vy = -6 * world.unit;
            p.size = 3 * s; p.a = 7 * s; p.life = p.maxLife = 1.2;
          }
        }
      }
      if (env.dusty > 0.2 && this.v > 3 * s && this.liftU < 1) {
        this.dustT -= dt * this.v / (28 * s) * env.dusty * (this.kind === 'elephant' ? 1.6 : 1);
        if (this.dustT <= 0) {
          this.dustT = 1;
          const p = ps.spawn(PT.DUST, 'sunny', this.x - this.len * 0.3 * s + U.rand(-8, 8) * s, this.y - 2 * s);
          if (p) {
            p.vx = -U.rand(4, 14) * s; p.vy = -U.rand(4, 10) * s;
            p.size = U.rand(3, 6) * s; p.a = 9 * s; p.b = 0.28 * env.dusty;
            p.life = p.maxLife = U.rand(0.7, 1.2);
          }
        }
      }
    }

    resolveMood(env, specific) {
      let m;
      if (this.fear > 0.35) m = 'scared';
      else if (specific) m = specific;
      else if (env.cold > 0.5) m = 'cold';
      else if (env.wetLook > 0.6) m = 'wet';
      else if (env.storm > 0.5) m = 'alert';
      else if (env.heat > 0.55) m = 'hot';
      else if (env.wet > 0.6 && env.heat > 0.2) m = 'happy';
      else m = 'calm';
      this.mood = m;
    }

    drawMood(ctx) {
      const icon = MOOD_ICONS[this.mood];
      if (!icon) return;
      const fs = U.clamp(8 + 6 * this.scale, 9, 19);
      const c = Math.cos(this.rot), sn = Math.sin(this.rot);
      const lx = this.hx, ly = this.hy - 18;
      const x = this.x + (lx * c - ly * sn) * this.scale;
      const y = this.y - this.lift + (lx * sn + ly * c) * this.scale - fs * 0.7;
      ctx.fillStyle = 'rgba(255,252,240,0.82)';
      ctx.beginPath();
      ctx.arc(x, y, fs * 0.72, 0, TAU);
      ctx.fill();
      ctx.font = fs + 'px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#000';
      ctx.fillText(icon, x, y + fs * 0.05);
    }
  }

  /* =================================================================
   * Lion
   * ================================================================= */
  class Lion extends Animal {
    constructor(name, male, size) {
      super('lion', name, size);
      this.male = male;
      this.len = 128; this.tall = male ? 80 : 68;
      this.bx0 = -92; this.bx1 = 80;
      this.stride = 10;
      this.lie = 0; this.sleep = 0; this.mouth = 0;
      this.roarT = 0; this.ringAcc = 0; this.zT = 1;
      this.tailPh = Math.random() * TAU;
      this.wantLie = false; this.wantSleep = false;
      this.hx = 52; this.hy = -64;
    }

    roar() {
      if (this.roarT > 0) return;
      this.roarT = 1.7;
      this.ringAcc = 0.3;
    }

    update(dt, world, env, ps) {
      this.lie = U.damp(this.lie, this.wantLie ? 1 : 0, 1.7, dt);
      this.sleep = U.damp(this.sleep, this.wantSleep && this.lie > 0.85 && this.roarT <= 0 ? 1 : 0, 1.0, dt);
      this.tailPh += dt * (1.4 + 3 * this.fear + 0.6 * this.lie);
      // head pose: standing → lying alert → sleeping on paws
      this.hx = U.lerp(U.lerp(52, 46, this.lie), 52, this.sleep);
      this.hy = U.lerp(U.lerp(-64, -42, this.lie), -18, this.sleep);
      if (this.roarT > 0) {
        this.roarT -= dt;
        this.mouth = U.damp(this.mouth, 1, 9, dt);
        this.ringAcc += dt;
        if (this.ringAcc > 0.3) {
          this.ringAcc = 0;
          const s = this.scale;
          const p = ps.spawn(PT.RING, '', this.x + (this.hx + 20) * s, this.y + (this.hy + 6) * s);
          if (p) { p.size = 4 * s; p.a = 70 * s; p.rot = -0.15; p.life = p.maxLife = 0.9; }
        }
      } else this.mouth = U.damp(this.mouth, 0, 6, dt);
      if (this.sleep > 0.7) {
        this.zT -= dt;
        if (this.zT <= 0) {
          this.zT = U.rand(0.9, 1.7);
          const s = this.scale;
          const p = ps.spawn(PT.ZZZ, '', this.x + (this.hx + 4) * s, this.y + (this.hy - 12) * s);
          if (p) { p.vy = -14 * s; p.vx = 5 * s; p.size = Math.max(7, 10 * s); p.life = p.maxLife = 1.8; }
        }
      }
    }

    _leg(ctx, hx, hy, off, front, lie, mv, w) {
      const ph = this.phase + off;
      const L = -hy;
      const sw = Math.sin(ph) * this.stride * mv;
      const lift = Math.max(0, Math.cos(ph)) * 5 * mv;
      let fx = hx + sw, fy = -lift;
      let kx = hx + sw * 0.45 + (front ? 3 : -7), ky = hy + L * 0.5 - lift * 0.5;
      if (lie > 0.001) {
        fx = U.lerp(fx, front ? hx + 26 : hx + 15, lie);
        fy = U.lerp(fy, -2, lie);
        kx = U.lerp(kx, front ? hx + 10 : hx - 7, lie);
        ky = U.lerp(ky, front ? hy + 5 : hy + 2, lie);
      }
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.quadraticCurveTo(kx, ky, fx, fy);
      ctx.stroke();
      ctx.lineWidth = w * 0.85;
      ctx.beginPath();
      ctx.moveTo(fx - 1, fy - w * 0.35);
      ctx.lineTo(fx + 4, fy - w * 0.35);
      ctx.stroke();
    }

    draw(ctx, pal) {
      const s = this.scale, P = pal.s;
      const body = this.male ? P.lionBody : P.lioness;
      const far = this.male ? P.lionFar : P.lionessFar;
      ctx.save();
      ctx.translate(this.x, this.y);
      ctx.fillStyle = P.shadow;
      ctx.beginPath();
      ctx.ellipse(-2 * s, 0, 56 * s, 6.5 * s, 0, 0, TAU);
      ctx.fill();
      ctx.scale(s, s);
      const lie = this.lie, mv = this.moving * (1 - lie);
      const by = U.lerp(-46, -19, lie) + Math.sin(this.phase * 2) * 1.3 * mv;
      const legTop = by + 6;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // far legs
      ctx.strokeStyle = far;
      this._leg(ctx, -26, legTop, 0, false, lie, mv, 9.5);
      this._leg(ctx, 32, legTop, PI * 0.5, true, lie, mv, 8.5);

      // tail
      const sw = Math.sin(this.tailPh) * 6;
      const tx = -44, ty = by - 4;
      const ex = U.lerp(-62 + sw, -84 + sw * 0.5, lie), ey = U.lerp(by + 30, -3, lie);
      ctx.strokeStyle = body;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.bezierCurveTo(tx - 16, ty - 4 + sw * 0.3, U.lerp(tx - 24, tx - 30, lie), U.lerp(ty + 14, -6, lie), ex, ey);
      ctx.stroke();
      ctx.fillStyle = P.lionDark;
      ctx.beginPath();
      ell(ctx, ex, ey + 1, 3.6, 5.2, 0.3);
      ctx.fill();

      // body
      ctx.fillStyle = body;
      ctx.beginPath();
      ell(ctx, -2, by, 44, 16.5);
      ell(ctx, -27, by - 1, 19, 18);
      ell(ctx, 25, by - 1, 21, 19.5);
      ctx.fill();
      const g = ctx.createLinearGradient(0, by - 20, 0, by + 18);
      g.addColorStop(0, 'rgba(70,40,10,0.22)');
      g.addColorStop(0.45, 'rgba(70,40,10,0)');
      g.addColorStop(1, 'rgba(255,235,200,0.28)');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.fillStyle = P.lionBelly;
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      ell(ctx, 4, by + 10, 30, 5.5);
      ctx.fill();
      ctx.globalAlpha = 1;

      // near legs
      ctx.strokeStyle = body;
      this._leg(ctx, -30, legTop, PI, false, lie, mv, 10.5);
      this._leg(ctx, 27, legTop, PI * 1.5, true, lie, mv, 9.5);

      // neck + head
      const hx = this.hx, hy = this.hy;
      ctx.lineWidth = 17;
      ctx.beginPath();
      ctx.moveTo(26, by - 4);
      ctx.quadraticCurveTo(38, U.lerp(by - 14, by - 4, this.sleep), hx - 4, hy + 3);
      ctx.stroke();
      if (this.male) {
        // mane: layered jagged ruff
        const t = this.seed + this.tailPh * 0.2;
        for (let layer = 0; layer < 2; layer++) {
          ctx.fillStyle = layer === 0 ? P.mane1 : P.mane2;
          const R = layer === 0 ? 27 : 21;
          const cx = hx - 6 + layer * 1.5, cy = hy + 4;
          ctx.beginPath();
          for (let k = 0; k <= 18; k++) {
            const a = (k / 18) * TAU;
            const r = (k % 2 ? R : R * 0.78) + Math.sin(t + k) * 1.2;
            const px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r * 1.05;
            if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fill();
        }
        ctx.fillStyle = P.mane1;
        ctx.beginPath();
        ell(ctx, hx - 16, hy + 16, 14, 20, 0.3);
        ctx.fill();
      }
      ctx.fillStyle = body;
      ctx.beginPath();
      ell(ctx, hx, hy, 13.5, 12.5);
      ctx.fill();
      // ear
      ctx.beginPath();
      ell(ctx, hx - 6, hy - 11, 4.6, 4.2);
      ctx.fill();
      ctx.fillStyle = P.lionDark;
      ctx.beginPath();
      ell(ctx, hx - 6, hy - 10.5, 2.2, 2);
      ctx.fill();
      // muzzle + jaw
      const mo = this.mouth;
      ctx.fillStyle = P.lionBelly;
      ctx.beginPath();
      ell(ctx, hx + 10, hy + 4, 8.5, 6.5);
      ctx.fill();
      if (mo > 0.05) {
        ctx.fillStyle = '#5a1e14';
        ctx.beginPath();
        ell(ctx, hx + 12, hy + 9 + mo * 2, 6 * mo + 1, 3.6 * mo + 0.5);
        ctx.fill();
        ctx.fillStyle = P.lionBelly;
        ctx.beginPath();
        ell(ctx, hx + 9, hy + 13 + mo * 4, 6.5, 3);
        ctx.fill();
      }
      ctx.fillStyle = '#3d2218';
      ctx.beginPath();
      ctx.moveTo(hx + 15, hy - 0.5);
      ctx.lineTo(hx + 19, hy + 0.5);
      ctx.lineTo(hx + 16.5, hy + 3.5);
      ctx.closePath();
      ctx.fill();
      // eye
      if (this.sleep > 0.5) {
        ctx.strokeStyle = '#3d2218';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(hx + 2.5, hy - 2.5);
        ctx.quadraticCurveTo(hx + 5, hy - 1, hx + 7.5, hy - 2.5);
        ctx.stroke();
      } else {
        ctx.fillStyle = '#2a1a10';
        ctx.beginPath();
        ell(ctx, hx + 5, hy - 3, 1.8, 1.5);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.8)';
        ctx.beginPath();
        ell(ctx, hx + 5.6, hy - 3.5, 0.6, 0.5);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  /* =================================================================
   * Elephant
   * ================================================================= */
  const TRUNK = {
    hang:  [100, -96, 110, -70, 104, -42, 108, -14],
    reach: [100, -96, 116, -74, 130, -40, 138, -6],
    raise: [100, -96, 120, -120, 132, -148, 116, -168],
    mouth: [100, -96, 118, -74, 108, -54, 92, -74],
  };

  class Elephant extends Animal {
    constructor(name, size, tusks, calf) {
      super('elephant', name, size);
      this.tusks = tusks;
      this.calf = calf;
      this.len = 190; this.tall = 172;
      this.bx0 = -90; this.bx1 = 144;
      this.stride = 9;
      this.tLift = 0; this.tReach = 0; this.tMouth = 0;
      this.earPh = Math.random() * TAU;
      this.tailPh = Math.random() * TAU;
      this.action = null; this.actionT = 0; this.fxAcc = 0;
      this.feeding = false;
      this.tp = new Float32Array(8);
      this.tipX = 0; this.tipY = 0;
      this.hx = 96; this.hy = -110;
      this.sprayKind = 0;
    }

    act(name, dur, kind) {
      if (this.action) return;
      this.action = name;
      this.actionT = dur;
      this.fxAcc = 0;
      this.sprayKind = kind || 0;
    }

    update(dt, world, env, ps) {
      this.earPh += dt * (1.3 * env.earFlap + this.fear * 3);
      this.tailPh += dt * 2.2;
      let tL = 0, tR = 0, tM = 0;
      if (this.action) {
        this.actionT -= dt;
        tL = this.action === 'trumpet' ? 1 : 0.82;
        if (this.actionT <= 0) this.action = null;
      } else if (this.feeding) {
        // drink/graze cycle: reach down (suck water / pluck grass) → curl to mouth
        const cyc = (world.time * 0.3 + this.seed) % 1;
        if (cyc < 0.62) tR = 1; else tM = 1;
      }
      this.tLift = U.damp(this.tLift, tL, 3, dt);
      this.tReach = U.damp(this.tReach, tR, 2.5, dt);
      this.tMouth = U.damp(this.tMouth, tM, 2.5, dt);
      this._computeTrunk();

      // particles from the trunk tip
      const s = this.scale;
      const pitch = this._pitch();
      const c = Math.cos(pitch), sn = Math.sin(pitch);
      const lx = this.tp[6] - 58, ly = this.tp[7] + 112;
      this.tipX = this.x + (58 + lx * c - ly * sn) * s;
      this.tipY = this.y + (-112 + lx * sn + ly * c) * s;
      if (this.action === 'trumpet') {
        this.fxAcc += dt;
        if (this.fxAcc > 0.24) {
          this.fxAcc = 0;
          const p = ps.spawn(PT.RING, '', this.tipX, this.tipY);
          if (p) { p.size = 4 * s; p.a = 80 * s; p.rot = -1.2; p.life = p.maxLife = 0.9; }
        }
      } else if (this.action === 'spray') {
        this.fxAcc += dt * 40;
        while (this.fxAcc >= 1) {
          this.fxAcc -= 1;
          const p = ps.spawn(PT.SPRAY, '', this.tipX, this.tipY);
          if (!p) break;
          p.vx = -U.rand(40, 110) * s; p.vy = -U.rand(20, 90) * s;
          p.size = U.rand(1, 2.4) * Math.max(0.6, s);
          p.color = this.sprayKind;
          p.groundY = this.y;
          p.life = p.maxLife = 1.5;
        }
      }
      this.hx = 92 + this.tLift * 6; this.hy = -112 - this.tLift * 10;
    }

    _pitch() { return -0.2 * this.tLift + 0.08 * this.tReach; }

    _computeTrunk() {
      let wR = this.tReach, wL = this.tLift, wM = this.tMouth;
      let wH = Math.max(0, 1 - (wR + wL + wM));
      const tot = wR + wL + wM + wH || 1;
      wR /= tot; wL /= tot; wM /= tot; wH /= tot;
      const sw = Math.sin(this.phase * 0.5) * 4 * this.moving;
      for (let i = 0; i < 8; i++) {
        this.tp[i] = TRUNK.hang[i] * wH + TRUNK.reach[i] * wR + TRUNK.raise[i] * wL + TRUNK.mouth[i] * wM;
      }
      this.tp[4] += sw * 0.6; this.tp[6] += sw;
    }

    _leg(ctx, hx, hy, off, front, mv, w, col, dark) {
      const ph = this.phase + off;
      const sw = Math.sin(ph) * this.stride * mv;
      const lift = Math.max(0, Math.cos(ph)) * 5 * mv;
      const fx = hx + sw, fy = -lift;
      ctx.strokeStyle = col;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.quadraticCurveTo(hx + sw * 0.5 + (front ? 3 : -3), hy * 0.45, fx, fy - w * 0.3);
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.beginPath();
      ell(ctx, fx, fy - 3, w * 0.62, 4);
      ctx.fill();
      // toenails + wrinkles
      ctx.fillStyle = 'rgba(235,225,205,0.75)';
      ctx.beginPath();
      ell(ctx, fx + w * 0.3, fy - 2.5, 2, 1.4);
      ell(ctx, fx + w * 0.05, fy - 2, 2, 1.4);
      ctx.fill();
      ctx.strokeStyle = dark;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      for (let k = 1; k < 4; k++) {
        const yy = fy - 8 - k * 5;
        const xx = U.lerp(fx, hx, (8 + k * 5) / -hy);
        ctx.moveTo(xx - w * 0.35, yy);
        ctx.quadraticCurveTo(xx, yy + 1.5, xx + w * 0.35, yy);
      }
      ctx.stroke();
    }

    draw(ctx, pal, world, env) {
      const s = this.scale, P = pal.s;
      ctx.save();
      ctx.translate(this.x, this.y);
      ctx.fillStyle = P.shadow;
      ctx.beginPath();
      ctx.ellipse(4 * s, 0, 86 * s, 9 * s, 0, 0, TAU);
      ctx.fill();
      ctx.scale(s, s);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const mv = this.moving;
      const bob = Math.sin(this.phase * 2) * 1.6 * mv;

      // far legs
      this._leg(ctx, -38, -72 + bob, 0, false, mv, 22, P.eleFar, 'rgba(0,0,0,0.2)');
      this._leg(ctx, 42, -72 + bob, PI * 0.5, true, mv, 21, P.eleFar, 'rgba(0,0,0,0.2)');

      ctx.translate(0, bob);
      // tail
      const tsw = Math.sin(this.tailPh) * 5;
      ctx.strokeStyle = P.eleDark;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(-74, -104);
      ctx.quadraticCurveTo(-84, -88, -80 + tsw, -62);
      ctx.stroke();
      ctx.fillStyle = '#2b2622';
      ctx.beginPath();
      ell(ctx, -80 + tsw, -59, 2.4, 4.5);
      ctx.fill();

      // body (saddle-backed silhouette)
      ctx.fillStyle = P.eleBody;
      ctx.beginPath();
      ell(ctx, -6, -98, 72, 46);
      ell(ctx, -46, -110, 32, 32);
      ell(ctx, 28, -116, 36, 34);
      ctx.fill();
      const g = ctx.createLinearGradient(0, -152, 0, -52);
      g.addColorStop(0, 'rgba(255,255,255,0.14)');
      g.addColorStop(0.5, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,0.22)');
      ctx.fillStyle = g;
      ctx.fill();
      // skin folds
      ctx.strokeStyle = 'rgba(0,0,0,0.14)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-52, -120); ctx.quadraticCurveTo(-60, -95, -50, -70);
      ctx.moveTo(10, -132); ctx.quadraticCurveTo(2, -100, 12, -64);
      ctx.moveTo(-20, -60); ctx.quadraticCurveTo(0, -56, 20, -60);
      ctx.stroke();
      if (env.wetLook > 0.1) { // rain sheen
        ctx.strokeStyle = 'rgba(235,245,255,' + (0.35 * env.wetLook).toFixed(3) + ')';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(-60, -132); ctx.quadraticCurveTo(-10, -150, 40, -146);
        ctx.stroke();
      }

      // near legs
      ctx.translate(0, -bob);
      this._leg(ctx, -48, -72 + bob, PI, false, mv, 24, P.eleBody, 'rgba(0,0,0,0.22)');
      this._leg(ctx, 32, -72 + bob, PI * 1.5, true, mv, 23, P.eleBody, 'rgba(0,0,0,0.22)');
      ctx.translate(0, bob);

      // head group (pitches up for trumpeting, down for drinking)
      ctx.save();
      ctx.translate(58, -112);
      ctx.rotate(this._pitch());
      ctx.translate(-58, 112);
      ctx.fillStyle = P.eleBody;
      ctx.beginPath();
      ell(ctx, 76, -106, 30, 31);
      ell(ctx, 84, -126, 18, 14);
      ctx.fill();
      // trunk (tapered cubic)
      const c = this.tp;
      let px = c[0], py = c[1];
      ctx.strokeStyle = P.eleBody;
      const N = 12;
      for (let i = 1; i <= N; i++) {
        const t = i / N;
        const x = bez(c, t, 0), y = bez(c, t, 1);
        ctx.lineWidth = U.lerp(19, 6.5, t);
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(x, y);
        ctx.stroke();
        px = x; py = y;
      }
      // trunk ridges
      ctx.strokeStyle = 'rgba(0,0,0,0.18)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      for (let i = 3; i < N; i++) {
        const t = i / N;
        const x = bez(c, t, 0), y = bez(c, t, 1);
        const x2 = bez(c, t + 0.02, 0), y2 = bez(c, t + 0.02, 1);
        let nx = -(y2 - y), ny = x2 - x;
        const nl = Math.hypot(nx, ny) || 1;
        const hw = U.lerp(19, 6.5, t) * 0.42;
        nx = (nx / nl) * hw; ny = (ny / nl) * hw;
        ctx.moveTo(x - nx, y - ny);
        ctx.lineTo(x + nx, y + ny);
      }
      ctx.stroke();
      // tusks
      if (this.tusks) {
        ctx.strokeStyle = '#f1e8d2';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(94, -86);
        ctx.quadraticCurveTo(110, -70, 120, -80);
        ctx.stroke();
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(116, -77);
        ctx.lineTo(122, -82);
        ctx.stroke();
      }
      // mouth + eye
      ctx.strokeStyle = 'rgba(40,25,25,0.6)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(86, -84);
      ctx.quadraticCurveTo(91, -80, 95, -84);
      ctx.stroke();
      ctx.fillStyle = '#231a16';
      ctx.beginPath();
      ell(ctx, 88, -110, 2.4, 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath();
      ctx.moveTo(83, -115); ctx.quadraticCurveTo(88, -118, 93, -114);
      ctx.stroke();
      // ear (big African ear, flapping = horizontal squash about its root)
      const flap = 0.74 + 0.26 * (0.5 + 0.5 * Math.sin(this.earPh));
      ctx.save();
      ctx.translate(66, -120);
      ctx.scale(flap, 1);
      ctx.fillStyle = P.eleEar;
      ctx.beginPath();
      ctx.moveTo(0, -12);
      ctx.bezierCurveTo(-24, -32, -54, -10, -48, 20);
      ctx.bezierCurveTo(-44, 46, -18, 54, -6, 38);
      ctx.bezierCurveTo(4, 22, 6, 2, 0, -12);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.25)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,230,230,0.18)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-4, -4); ctx.quadraticCurveTo(-22, 2, -34, 18);
      ctx.moveTo(-6, 10); ctx.quadraticCurveTo(-18, 20, -22, 36);
      ctx.stroke();
      ctx.restore();
      ctx.restore(); // head group
      ctx.restore();
    }
  }

  /* =================================================================
   * Leopard
   * ================================================================= */
  const LEO_TAIL_STAND = [-40, -3, -60, 8, -84, 20, -94, 2];
  const LEO_TAIL_DRAPE = [-40, -3, -44, 20, -40, 42, -46, 58];

  class Leopard extends Animal {
    constructor(name, size, homeD) {
      super('leopard', name, size);
      this.len = 120; this.tall = 56;
      this.bx0 = -100; this.bx1 = 62;
      this.stride = 9;
      this.homeD = homeD; this.d = homeD;
      this.state = 'prowl'; this.stateT = U.rand(2, 5);
      this.crouch = 0; this.gallop = 0; this.drape = 0;
      this.tree = null; this.cool = U.rand(3, 8); this.dRate = 0.2;
      this.tailPh = Math.random() * TAU;
      this.tc = new Float32Array(8);
      this.spots = [];
      const rng = U.makeRng(Math.floor(this.seed * 1000) + 3);
      while (this.spots.length < 30) {
        const u = rng() * 2 - 1, v = rng() * 2 - 1;
        if (u * u + v * v * 1.1 > 0.9) continue;
        this.spots.push({ u, v, r: 1.6 + rng() * 1.6, a: rng() * TAU });
      }
      this.hx = 44; this.hy = -43;
    }

    _decide(world, env, trees, others) {
      const u = world.unit;
      // solitary animals: don't crowd the other leopard
      for (const o of others) {
        if (o === this || o.tree) continue;
        if (o.x > this.x && o.x - this.x < 190 * u) {
          this.state = 'stalk'; this.stateT = U.rand(3, 5); return;
        }
      }
      if (this.cool <= 0) {
        let best = null;
        for (const t of trees) {
          if (t.occupant) continue;
          const dx = t.x - this.x;
          if (dx > 30 * u && dx < world.W * 0.5 && (!best || dx < best.x - this.x)) best = t;
        }
        if (best && Math.random() < U.clamp(0.4 * env.climbMul, 0, 0.92)) {
          this.state = 'toTree';
          this.tree = best;
          best.occupant = this;
          const dist = best.x - this.x;
          const sp = 38 * u * env.speedMul;
          this.dRate = Math.max(0.05, Math.abs(best.d - this.d) / Math.max(0.6, dist / sp));
          return;
        }
        this.cool = U.rand(2, 4);
      }
      const r = Math.random();
      const pSprint = 0.22 * env.activity * (1 - env.cold * 0.6);
      if (r < pSprint) { this.state = 'sprint'; this.stateT = U.rand(1.1, 2.3); }
      else if (r < pSprint + 0.25 + 0.35 * env.storm) { this.state = 'stalk'; this.stateT = U.rand(3, 6); }
      else { this.state = 'prowl'; this.stateT = U.rand(3, 7) / Math.max(0.5, env.activity); }
    }

    update(dt, world, env, ps, trees, others) {
      const u = world.unit;
      this.stateT -= dt;
      this.cool -= dt;
      this.tailPh += dt * (1.6 + 2 * this.fear);
      const boost = 1 + 0.9 * this.fear;
      const prowl = 38 * u * env.speedMul * boost;
      let targetV = prowl, crouchT = 0, gallopT = 0, rotT = 0, drapeT = 0;
      let freeDepth = true;
      const T = this.tree;

      switch (this.state) {
        case 'prowl':
          if (this.stateT <= 0) this._decide(world, env, trees, others);
          break;
        case 'stalk':
          targetV = 15 * u * env.speedMul * boost; crouchT = 1;
          if (this.stateT <= 0 || this.fear > 0.5) { this.state = 'prowl'; this.stateT = U.rand(2, 4); }
          break;
        case 'sprint':
          targetV = 140 * u * env.speedMul; gallopT = 1;
          if (this.stateT <= 0) { this.state = 'prowl'; this.stateT = U.rand(3, 6); }
          break;
        case 'toTree': {
          if (env.storm > 0.5 || this.fear > 0.4) { this._leaveTree(); break; } // lightning → avoid trees
          const tx = T.x - 4 * T.scale;
          const dist = tx - this.x;
          targetV = dist > 0 ? Math.min(prowl * 1.1, dist * 2.2 + 3 * u) : 0;
          freeDepth = false;
          this.d += U.clamp(T.d - this.d, -this.dRate * dt, this.dRate * dt);
          if (dist < 2.5 * u && Math.abs(T.d - this.d) < 0.012) {
            this.d = T.d;
            this.state = 'climb';
            this.v = 0;
          }
          break;
        }
        case 'climb':
          targetV = 0; freeDepth = false; rotT = -1.25;
          this.x = U.damp(this.x, T.x - 4 * T.scale, 6, dt);
          this.liftU += 48 * dt;
          this.phase += dt * 9;
          if (this.liftU >= this._perchU() - 4) {
            this.state = 'perch';
            this.stateT = U.rand(6, 11) * (1 + env.rainy);
          }
          break;
        case 'perch':
          targetV = 0; freeDepth = false; drapeT = 1;
          this.x = U.damp(this.x, T.x + T.PERCH_X * T.scale, 3, dt);
          this.liftU = U.damp(this.liftU, this._perchU(), 4, dt);
          if (this.stateT <= 0 || env.storm > 0.5 || this.fear > 0.5) this.state = 'descend';
          break;
        case 'descend':
          targetV = 0; freeDepth = false; rotT = 1.25;
          this.x = U.damp(this.x, T.x + 5 * T.scale, 5, dt);
          this.liftU -= 55 * dt;
          this.phase += dt * 9;
          if (this.liftU <= 0) {
            this.liftU = 0;
            this._leaveTree();
          }
          break;
      }

      this.crouch = U.damp(this.crouch, crouchT, 4, dt);
      this.gallop = U.damp(this.gallop, gallopT, 4, dt);
      this.drape = U.damp(this.drape, drapeT, 3, dt);
      this.ybot = 56 * this.drape; // dangling legs + tail extend below the branch
      this.rot = U.damp(this.rot, rotT, 5, dt);
      this.stride = U.lerp(9, 21, this.gallop);

      if (this.state === 'prowl' || this.state === 'stalk' || this.state === 'sprint' || this.state === 'toTree') {
        this.v = U.damp(this.v, targetV, this.state === 'sprint' ? 3 : 2, dt);
        this.x += this.v * dt;
        this.vx = this.v;
        this.advanceGait(dt, this.v);
      } else {
        this.v = 0; this.vx = 0;
        this.moving = U.damp(this.moving, this.state === 'perch' ? 0 : 1, 5, dt);
      }
      if (freeDepth) this.d = U.damp(this.d, U.clamp(this.homeD + this.dodge, 0, 1), 0.8, dt);

      // seamless loop (never while in a tree)
      if (!this.tree && this.x - this.len * 0.6 * this.scale > world.W + world.pad) {
        this.x = -world.pad - this.len * 0.6 * this.scale;
      }

      // head position for mood/breath (local units)
      const by = this._bodyY();
      this.hx = U.lerp(44, 50, this.crouch);
      this.hy = by + U.lerp(-9, -1, this.crouch) + this.drape * 3;
    }

    _leaveTree() {
      if (this.tree) this.tree.occupant = null;
      this.tree = null;
      this.state = 'prowl';
      this.stateT = U.rand(3, 6);
      this.cool = U.rand(12, 20);
    }

    _perchU() { return (this.tree.PERCH_H * this.tree.scale) / Math.max(1e-3, this.scale); }
    get sortY() { return this.tree ? this.tree.y + 0.5 : this.y; }

    _bodyY() {
      let by = U.lerp(-34, -23, this.crouch);
      by += Math.sin(this.phase * 2) * 2.4 * this.gallop;
      return U.lerp(by, -6, this.drape);
    }

    _leg(ctx, hx, hy, off, front, w) {
      const mv = this.moving * (1 - this.drape);
      const ph = this.phase + off;
      const L = -hy;
      const sw = Math.sin(ph) * this.stride * mv;
      const lift = Math.max(0, Math.cos(ph)) * (4 + 6 * this.gallop) * mv;
      let fx = hx + sw, fy = -lift;
      let kx = hx + sw * 0.5 + (front ? 2 : -6), ky = hy + L * 0.5 - lift * 0.4;
      const dr = this.drape;
      if (dr > 0.001) { // legs dangle either side of the branch
        const dsw = Math.sin(this.tailPh * 0.5 + off) * 2;
        fx = U.lerp(fx, hx + 2 + dsw, dr); fy = U.lerp(fy, hy + 22, dr);
        kx = U.lerp(kx, hx + 1, dr); ky = U.lerp(ky, hy + 11, dr);
      }
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.quadraticCurveTo(kx, ky, fx, fy);
      ctx.stroke();
      ctx.lineWidth = w * 0.85;
      ctx.beginPath();
      ctx.moveTo(fx - 1, fy - w * 0.3);
      ctx.lineTo(fx + 3, fy - w * 0.3);
      ctx.stroke();
    }

    draw(ctx, pal) {
      const s = this.scale, P = pal.s;
      ctx.save();
      ctx.translate(this.x, this.y - this.lift);
      if (this.liftU < 1) {
        ctx.fillStyle = P.shadow;
        ctx.beginPath();
        ctx.ellipse(0, 0, 50 * s, 5 * s, 0, 0, TAU);
        ctx.fill();
      }
      if (Math.abs(this.rot) > 0.001) ctx.rotate(this.rot);
      ctx.scale(s, s);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const g = this.gallop;
      const by = this._bodyY();
      const legTop = by + 5;
      // gait offsets blend walk (lateral sequence) → bound/gallop
      const oHL = 0, oFL = U.lerp(PI * 0.5, PI, g), oHR = U.lerp(PI, 0.45, g), oFR = U.lerp(PI * 1.5, PI + 0.45, g);

      ctx.strokeStyle = P.leoFar;
      this._leg(ctx, -24, legTop, oHL, false, 6.5);
      this._leg(ctx, 28, legTop, oFL, true, 6);

      // tail (bezier blended between standing curl and hanging-from-branch)
      const tsw = Math.sin(this.tailPh) * 5;
      const tc = this.tc;
      for (let i = 0; i < 8; i++) tc[i] = U.lerp(LEO_TAIL_STAND[i], LEO_TAIL_DRAPE[i], this.drape);
      for (let i = 1; i < 8; i += 2) tc[i] += by; // tail poses are authored relative to the body line
      tc[3] += tsw * 0.4; tc[4] += tsw * 0.7; tc[6] += tsw; tc[7] -= Math.abs(tsw) * 0.4 * (1 - this.drape);
      tc[7] += this.crouch * 10;
      ctx.strokeStyle = P.leoBody;
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(tc[0], tc[1]);
      ctx.bezierCurveTo(tc[2], tc[3], tc[4], tc[5], tc[6], tc[7]);
      ctx.stroke();
      ctx.fillStyle = P.leoSpot;
      ctx.beginPath();
      for (let k = 1; k <= 6; k++) {
        const t = k / 7;
        ell(ctx, bez(tc, t, 0), bez(tc, t, 1), 1.5, 1.5);
      }
      ctx.fill();
      ctx.fillStyle = '#f6efe0';
      ctx.beginPath();
      ell(ctx, tc[6], tc[7], 2.2, 2.2);
      ctx.fill();

      // body
      const stretch = 1 + 0.08 * g * Math.sin(this.phase * 2);
      ctx.fillStyle = P.leoBody;
      ctx.beginPath();
      ell(ctx, 0, by, 40 * stretch, 12.5);
      ell(ctx, -24, by - 1, 15, 13.5);
      ell(ctx, 24, by - 0.5, 15, 13.5);
      ctx.fill();
      const gr = ctx.createLinearGradient(0, by - 14, 0, by + 14);
      gr.addColorStop(0, 'rgba(90,55,10,0.2)');
      gr.addColorStop(0.5, 'rgba(90,55,10,0)');
      gr.addColorStop(1, 'rgba(255,245,225,0.4)');
      ctx.fillStyle = gr;
      ctx.fill();
      // rosettes
      ctx.strokeStyle = P.leoSpot;
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      for (const sp of this.spots) {
        const cx = sp.u * 38 * stretch - 1, cy = by + sp.v * 10.5;
        ctx.moveTo(cx + Math.cos(sp.a) * sp.r, cy + Math.sin(sp.a) * sp.r);
        ctx.arc(cx, cy, sp.r, sp.a, sp.a + 4.4);
      }
      ctx.stroke();

      ctx.strokeStyle = P.leoBody;
      this._leg(ctx, -27, legTop, oHR, false, 7);
      this._leg(ctx, 25, legTop, oFR, true, 6.5);
      // leg spots
      ctx.fillStyle = P.leoSpot;
      ctx.beginPath();
      ell(ctx, -28, legTop + 6, 1.3, 1.3); ell(ctx, -25, legTop + 11, 1.2, 1.2);
      ell(ctx, 25, legTop + 6, 1.2, 1.2); ell(ctx, 27, legTop + 11, 1.1, 1.1);
      ctx.fill();

      // neck + head
      const hx = this.hx, hy = this.hy;
      ctx.strokeStyle = P.leoBody;
      ctx.lineWidth = 11;
      ctx.beginPath();
      ctx.moveTo(26, by - 3);
      ctx.lineTo(hx - 4, hy + 2);
      ctx.stroke();
      ctx.fillStyle = P.leoBody;
      ctx.beginPath();
      ell(ctx, hx, hy, 9.5, 8.5);
      ell(ctx, hx - 4, hy - 8, 3.2, 3.3);
      ctx.fill();
      ctx.fillStyle = P.leoSpot;
      ctx.beginPath();
      ell(ctx, hx - 4, hy - 7.6, 1.5, 1.6);
      ell(ctx, hx - 3, hy - 3, 1, 1);
      ell(ctx, hx - 5, hy + 1, 1, 1);
      ell(ctx, hx + 1, hy - 6, 0.9, 0.9);
      ctx.fill();
      ctx.fillStyle = P.leoBelly;
      ctx.beginPath();
      ell(ctx, hx + 7, hy + 2.5, 5.5, 4.2);
      ctx.fill();
      ctx.fillStyle = '#3a2416';
      ctx.beginPath();
      ell(ctx, hx + 11.5, hy + 1, 1.8, 1.3);
      ctx.fill();
      ctx.fillStyle = '#c9d64a';
      ctx.beginPath();
      ell(ctx, hx + 3.5, hy - 2.5, 1.9, 1.3);
      ctx.fill();
      ctx.fillStyle = '#1a120a';
      ctx.beginPath();
      ell(ctx, hx + 3.8, hy - 2.5, 0.7, 1.1);
      ctx.fill();
      ctx.restore();
    }
  }

  /* =================================================================
   * Group helpers
   * ================================================================= */
  /** Seamless loop for a whole group: once EVERY member has left the
   *  right edge, shift the group so its leader sits just off the left. */
  function wrapGroup(group, world) {
    let minX = Infinity, maxX = -Infinity;
    for (const m of group.members) {
      if (m.bounds.x0 < minX) minX = m.bounds.x0;
      if (m.bounds.x1 > maxX) maxX = m.bounds.x1;
    }
    if (minX > world.W + world.pad) {
      const shift = maxX + world.pad;
      group.x -= shift;
      for (const m of group.members) { m.teleport(-shift); m.updateBounds(); }
      if (group.onWrap) group.onWrap();
    }
  }

  /* =================================================================
   * LionPride — group movement, slow patrol, frequent rests
   * ================================================================= */
  class LionPride {
    constructor() {
      this.kind = 'pride';
      this.members = [
        new Lion('Male lion', true, 1.08),
        new Lion('Lioness', false, 0.95),
        new Lion('Lioness', false, 0.9),
      ];
      this.offs = [{ x: 0, d: 0 }, { x: -120, d: 0.14 }, { x: -230, d: -0.08 }];
      this.baseD = 0.7;
      this.x = 0; this.speed = 0;
      this.state = 'patrol';
      this.stateT = U.rand(8, 14);
    }
    init(world, fx) {
      this.x = fx * world.W;
      const u = world.unit;
      this.members.forEach((m, i) => {
        m.x = this.x + this.offs[i].x * u * 0.8;
        m.d = this.baseD + this.offs[i].d;
        m.place(world); m.updateBounds();
      });
    }
    get statusText() {
      if (this.state === 'rest') return this.members.some((m) => m.sleep > 0.5) ? 'napping in the heat' : 'resting together';
      return this.members[0].roarT > 0 ? 'roaring on patrol' : 'slow patrol';
    }

    update(dt, world, env, ps) {
      const u = world.unit;
      let fearMax = 0;
      for (const m of this.members) fearMax = Math.max(fearMax, m.fear);
      this.stateT -= dt;
      if (this.state === 'rest' && fearMax > 0.35) { this.state = 'patrol'; this.stateT = U.rand(6, 10); }
      if (this.stateT <= 0) {
        if (this.state === 'patrol') {
          const pRest = U.clamp(0.3 * env.restMul, 0.06, 0.88);
          if (Math.random() < pRest && fearMax < 0.2) {
            this.state = 'rest';
            this.stateT = U.rand(7, 13) * Math.sqrt(Math.max(0.4, env.restMul));
          } else this.stateT = U.rand(8, 15) / Math.max(0.5, env.activity);
        } else {
          this.state = 'patrol';
          this.stateT = U.rand(9, 16) / Math.max(0.5, env.activity);
        }
      }
      const resting = this.state === 'rest';
      const walk = 22 * u * env.speedMul * (1 + 1.3 * fearMax);
      this.speed = U.damp(this.speed, resting ? 0 : walk, 1.2, dt);
      this.x += this.speed * dt;
      // the male roars now and then (more when the storm agitates the pride)
      if (Math.random() < dt * (0.02 * env.activity + 0.05 * env.storm)) this.members[0].roar();

      const spread = env.cohesion;
      for (let i = 0; i < this.members.length; i++) {
        const m = this.members[i], o = this.offs[i];
        const tx = this.x + (o.x * spread + Math.sin(world.time * 0.25 + m.seed) * 6) * u;
        m.senseHazards(dt, world);
        m.follow(dt, tx, this.speed, walk * 1.6 + 8 * u);
        m.d = U.damp(m.d, U.clamp(this.baseD + o.d * spread + m.dodge, 0, 1), 1, dt);
        m.place(world);
        m.wantLie = resting && m.v < 4 * u;
        m.wantSleep = resting && (i !== 0 || env.heat > 0.4) && env.storm < 0.3;
        m.update(dt, world, env, ps);
        m.ambient(dt, world, env, ps);
        m.updateBounds();
        m.resolveMood(env, m.roarT > 0 ? 'vocal' : m.sleep > 0.5 ? 'sleepy' : null);
      }
      wrapGroup(this, world);
    }
  }

  /* =================================================================
   * ElephantHerd — slow, tight family group, drinks at the waterhole,
   * grazes, trumpets, sprays dust / water.
   * ================================================================= */
  class ElephantHerd {
    constructor() {
      this.kind = 'herd';
      this.members = [
        new Elephant('Matriarch', 1.1, true, false),
        new Elephant('Calf', 0.55, false, true),
        new Elephant('Young bull', 0.98, true, false),
      ];
      // formation offsets (units) and gathering spots around the pond (× pond.rx)
      this.offs = [{ x: 0, d: 0, gx: -0.2, gd: 0 }, { x: -110, d: 0.13, gx: 0.45, gd: 0.1 }, { x: -260, d: 0.05, gx: -0.85, gd: 0.04 }];
      this.baseD = 0.36;
      this.x = 0; this.speed = 0;
      this.state = 'walk';
      this.stateT = U.rand(8, 12);
      this.passedPond = false;
      this.onWrap = () => { this.passedPond = false; };
    }
    init(world, fx) {
      this.x = fx * world.W;
      const u = world.unit;
      this.members.forEach((m, i) => {
        m.x = this.x + this.offs[i].x * u * 0.8;
        m.d = this.baseD + this.offs[i].d;
        m.place(world); m.updateBounds();
      });
      // if we start past the pond, don't stop there this pass
      this.passedPond = this.members[0].x > world.pond.x - world.pond.rx * 1.2;
    }
    get statusText() {
      if (this.state === 'drink') return 'drinking at the waterhole';
      if (this.state === 'graze') return 'grazing';
      return this.members.some((m) => m.action === 'trumpet') ? 'trumpeting' : 'migrating slowly';
    }
    startle() {
      for (const m of this.members) if (Math.random() < 0.7) m.act('trumpet', U.rand(1.2, 1.8));
    }

    update(dt, world, env, ps) {
      const u = world.unit, pond = world.pond;
      let fearMax = 0;
      for (const m of this.members) fearMax = Math.max(fearMax, m.fear);
      this.stateT -= dt;
      const lead = this.members[0];
      const spread = env.cohesion;

      if (this.state === 'walk') {
        if (!this.passedPond && lead.x > pond.x - pond.rx * 1.25) {
          this.passedPond = true;
          if (lead.x < pond.x - pond.rx * 0.35 && Math.random() < U.clamp(env.thirst * 0.9, 0.15, 0.95) && fearMax < 0.3) {
            this.state = 'drink';
            this.stateT = U.rand(9, 14) * (0.7 + 0.5 * env.thirst);
          }
        } else if (this.stateT <= 0) {
          if (Math.random() < 0.32 * U.lerp(0.6, 1.6, env.wet) && fearMax < 0.3) {
            this.state = 'graze'; this.stateT = U.rand(4, 8);
          } else this.stateT = U.rand(8, 14) / Math.max(0.5, env.activity);
        }
      } else if (this.stateT <= 0 || fearMax > 0.45) {
        const wasDrinking = this.state === 'drink';
        this.state = 'walk';
        this.stateT = U.rand(8, 14) / Math.max(0.5, env.activity);
        // re-anchor the formation on the most advanced member so nobody walks backwards
        let anchor = -Infinity;
        for (let i = 0; i < this.members.length; i++) {
          anchor = Math.max(anchor, this.members[i].x - this.offs[i].x * spread * u);
        }
        this.x = anchor;
        if (wasDrinking) {
          const m = this.members[U.randInt(0, 2)];
          m.act('spray', 2.2, 0); // splash water over the back after drinking
        }
      }

      const walking = this.state === 'walk';
      const walk = 19 * u * env.speedMul * (1 + 1.2 * fearMax);
      this.speed = U.damp(this.speed, walking ? walk : 0, 0.9, dt);
      if (walking) this.x += this.speed * dt;

      // individual behaviours
      for (const m of this.members) {
        if (!m.action) {
          if (Math.random() < dt * (0.012 * env.activity + 0.04 * env.storm + 0.15 * m.tornadoFear)) m.act('trumpet', U.rand(1.2, 1.8));
          else if (walking && Math.random() < dt * 0.02 * env.dusty) m.act('spray', 2.2, 1); // dust bath
        }
      }

      const drinking = this.state === 'drink';
      const dRim = world.dAtY(pond.y + pond.ry * 0.6);
      for (let i = 0; i < this.members.length; i++) {
        const m = this.members[i], o = this.offs[i];
        m.senseHazards(dt, world);
        let tx, td;
        if (drinking) {
          tx = pond.x + o.gx * pond.rx;
          td = dRim + o.gd;
        } else {
          tx = this.x + (o.x * spread + Math.sin(world.time * 0.2 + m.seed) * 5) * u;
          td = this.baseD + o.d * spread;
        }
        // the calf sticks close to the matriarch
        if (m.calf && !drinking) tx = Math.min(tx, this.members[0].x - 60 * u * spread);
        m.follow(dt, tx, walking ? this.speed : 0, walk * 1.5 + 6 * u);
        m.d = U.damp(m.d, U.clamp(td + m.dodge, -0.1, 1), 0.9, dt);
        m.place(world);
        m.feeding = (drinking && Math.abs(tx - m.x) < 30 * u) || (this.state === 'graze' && m.v < 3 * u);
        m.update(dt, world, env, ps);
        m.ambient(dt, world, env, ps);
        m.updateBounds();
        let mood = null;
        if (m.action === 'trumpet') mood = 'vocal';
        else if (m.action === 'spray') mood = 'wet';
        else if (m.feeding) mood = drinking ? 'thirsty' : 'grazing';
        m.resolveMood(env, mood);
      }
      wrapGroup(this, world);
    }
  }

  SV.Animal = Animal;
  SV.Lion = Lion;
  SV.Elephant = Elephant;
  SV.Leopard = Leopard;
  SV.LionPride = LionPride;
  SV.ElephantHerd = ElephantHerd;
  SV.MOOD_ICONS = MOOD_ICONS;
})();
