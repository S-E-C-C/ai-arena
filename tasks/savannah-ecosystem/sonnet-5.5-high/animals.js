'use strict';
/* ==========================================================================
 * animals.js — Animal base class, Herd (group state machine), Lion,
 * Elephant and Leopard. Every animal is drawn with hand-made canvas paths.
 *
 * Local drawing space: origin = ground contact point under the body centre,
 * +x = forward (always travelling to the right), -y = up.
 * ========================================================================== */

const MOOD_FONT = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';

class Animal {
  constructor(world, o) {
    this.world = world;
    this.kind = o.kind;
    this.size = o.size || 1;
    this.lane = o.lane;              // vertical lane as a fraction of H (depth)
    this.laneOverride = null;
    this.x = o.x;
    this.y = o.lane * world.H;
    this.vx = 0;
    this.phase = rand(0, TAU);       // walk-cycle phase
    this.t = rand(0, 50);
    this.hbL = -60; this.hbR = 80;   // horizontal hit-box (local units) — used by the lightning safe zone
    this.height = 80;                // for mood bubble placement
    this.speedCap = 80;              // upper bound of its speed (lightning look-ahead)
    this.dustSize = 1;
    this.mood = null; this.moodShown = ''; this.moodA = 0;
    this.panic = 0;
    this.dustT = rand(0, 0.2);
    this.lockY = false; this.lockScale = 0;
    this.herd = null; this.slot = 0; this.delay = 0;
  }
  get scale() { return this.lockScale || this.size * this.world.sc(this.y); }
  get sortY() { return this.y + 0.5; }
  get label() { return this.kind; }

  /** Shared per-frame logic: tornado panic, lane (depth) smoothing, mood fade. */
  updateCommon(dt) {
    const w = this.world, tor = w.weather.tornado;
    this.t += dt;
    let target = 0;
    if (tor.active) target = clamp(1 - Math.abs(tor.x - this.x) / 380, 0, 1) * tor.intensity;
    this.panic = damp(this.panic, target, 3, dt);
    if (!this.lockY) {
      let ly = (this.laneOverride != null ? this.laneOverride : this.lane) * w.H;
      // near a tornado, give it a wide berth by moving to another depth lane
      if (this.panic > 0.02) ly = clamp(ly + (this.y >= tor.y ? 1 : -1) * 70 * this.panic, w.H * 0.68, w.H * 0.93);
      this.y = damp(this.y, ly, 1.5, dt);
    }
    this.moodA = damp(this.moodA, this.mood ? 1 : 0, 5, dt);
    if (this.mood) this.moodShown = this.mood;
  }

  advance(dt) {
    const w = this.world;
    this.x += this.vx * dt;
    while (this.x >= w.W + MARGIN) this.x -= w.P; // seamless wrap: re-enter from the left, off-screen
    while (this.x < -MARGIN - 40) this.x += w.P;
  }

  emitDust(dt) {
    const sp = Math.abs(this.vx);
    if (sp < 10) return;
    this.dustT -= dt;
    if (this.dustT > 0) return;
    this.dustT = 0.1 + Math.random() * 0.12;
    const f = this.world.dustFactor;
    if (Math.random() > f) return;
    const s = this.scale;
    this.world.particles.spawnDust(this.x - 30 * s + rand(-8, 8), this.y - 3, -sp * 0.25, rand(-14, -4),
      rand(3, 6) * s * this.dustSize, rand(0.7, 1.3), 0.32 * f);
  }

  draw(ctx) {
    const s = this.scale;
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.scale(s, s);
    this.render(ctx);
    ctx.restore();
  }

  drawMood(ctx) {
    if (this.moodA < 0.03) return;
    const k = this.world.uiScale, s = this.scale;
    const x = this.x, y = this.y - this.height * s - 14 * k - Math.sin(this.t * 2) * 2;
    ctx.globalAlpha = this.moodA * 0.95;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath(); ctx.arc(x, y, 11 * k, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.moveTo(x - 3 * k, y + 9 * k); ctx.lineTo(x, y + 15 * k); ctx.lineTo(x + 3 * k, y + 9 * k); ctx.fill();
    ctx.font = `${13 * k}px ${MOOD_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#222';
    ctx.fillText(this.moodShown, x, y + 1);
    ctx.globalAlpha = 1;
  }
}

/* ==========================================================================
 * Herd — a group-level state machine shared by lions and elephants.
 *
 * The herd owns an `anchor` position that travels at `speed`; each member
 * chases its own slot (anchor − slot·spread). `spread` comes from the
 * ecology (cohesion): small in the dry season / cold weather (tight groups),
 * large in the wet season and during tornados (scattered).
 * ========================================================================== */
class Herd {
  constructor(world, anchor, baseSpeed) {
    this.world = world;
    this.anchor = anchor;
    this.baseSpeed = baseSpeed;
    this.members = [];
    this.mode = 'walk';
    this.timer = rand(8, 14);
    this.modeTime = 0;
    this.speed = baseSpeed;
  }
  add(a, slot, delay) { a.herd = this; a.slot = slot; a.delay = delay; this.members.push(a); return a; }
  spread() { return this.world.eco.spread * this.world.boost; }
  setMode(mode, dur) { this.mode = mode; this.timer = dur; this.modeTime = 0; }
  targetSpeed() { return this.baseSpeed; }
  choose() { this.setMode('walk', rand(10, 18)); }
  extra() {}

  /** Velocity a member should have so it keeps its slot inside the group. */
  followVel(a) {
    const d = wrapDiff(this.anchor - a.slot * this.spread() - a.x, this.world.P);
    // never negative: animals only ever travel left → right (a member ahead of its slot just waits)
    return Math.max(0, this.speed + clamp(d * 0.9, -0.5 * this.baseSpeed, 0.9 * this.baseSpeed));
  }

  scared() {
    if (this.world.eco.panic > 0.3) return true;
    for (let i = 0; i < this.members.length; i++) if (this.members[i].panic > 0.35) return true;
    return false;
  }

  update(dt) {
    this.modeTime += dt;
    this.timer -= dt;
    this.speed = damp(this.speed, this.targetSpeed(), 0.9, dt);
    this.anchor += this.speed * dt;
    const w = this.world;
    while (this.anchor >= w.W + MARGIN) this.anchor -= w.P;
    if (this.mode !== 'walk' && this.scared()) this.setMode('walk', rand(6, 10)); // flee: abort resting/drinking
    else if (this.timer <= 0) this.choose();
    this.extra(dt);
  }
}

/** Lion pride: walks slowly, sometimes patrols (slower, head low) or lies down together. */
class LionPride extends Herd {
  targetSpeed() {
    const e = this.world.eco;
    if (this.mode === 'rest') return 0;
    return this.baseSpeed * e.speed * (this.mode === 'patrol' ? 0.5 : 1);
  }
  choose() {
    const e = this.world.eco;
    if (e.panic > 0.3) return this.setMode('walk', rand(6, 10));
    // Rest is more likely when it is cold/stormy (e.rest) and in the dry-season heat.
    const m = weighted({ walk: 5, patrol: 2.2 * Math.min(e.activity, 1.4), rest: this.mode === 'rest' ? 0 : 1.7 * e.rest });
    if (m === 'walk') this.setMode('walk', rand(12, 22));
    else if (m === 'patrol') this.setMode('patrol', rand(8, 14));
    else this.setMode('rest', rand(5, 10));
  }
}

/** Elephant herd: slow, drinks at the waterhole, occasionally stands and trumpets. */
class ElephantHerd extends Herd {
  constructor(world, anchor, base) { super(world, anchor, base); this.pondRolled = false; }
  targetSpeed() {
    const e = this.world.eco;
    switch (this.mode) {
      case 'drink': return 0;
      case 'idle': return 0;
      case 'trumpet': return this.baseSpeed * e.speed * 0.12;
      default: return this.baseSpeed * e.speed;
    }
  }
  choose() {
    const e = this.world.eco;
    const m = weighted({ walk: 6, idle: this.mode === 'idle' ? 0 : 1.1 * e.rest, trumpet: this.mode === 'trumpet' ? 0 : 0.9 * e.activity });
    if (e.panic > 0.3 || m === 'walk') this.setMode('walk', rand(9, 18));
    else if (m === 'idle') this.setMode('idle', rand(3, 6));
    else this.setMode('trumpet', rand(3, 4.5));
  }
  /** When the herd crosses the waterhole, roll once whether it stops to drink. Dry season → thirstier. */
  extra() {
    const w = this.world, pd = w.env.pond, e = w.eco;
    if (this.mode === 'walk' && !this.pondRolled && Math.abs(this.anchor - pd.x) < 14) {
      this.pondRolled = true;
      if (e.panic < 0.2 && chance(clamp(0.5 * e.drink, 0, 0.95))) this.setMode('drink', rand(6, 9));
    }
    if (this.anchor < pd.x - pd.rx * 1.8) this.pondRolled = false;
  }
}

/* ==========================================================================
 * Lion
 * ========================================================================== */
class Lion extends Animal {
  constructor(world, o) {
    super(world, Object.assign({ kind: 'lion' }, o));
    this.male = !!o.male;
    this.hbL = -62; this.hbR = this.male ? 88 : 80;
    this.height = this.male ? 100 : 78; this.speedCap = 95; this.dustSize = 1;
    this.lie = 0; this.dip = 0;
    this.col = this.male ? [200, 150, 78] : [218, 168, 94];
  }
  update(dt) {
    this.updateCommon(dt);
    const h = this.herd, w = this.world;
    const target = h.followVel(this) * (1 + this.panic * 0.45);
    this.vx = damp(this.vx, target, 2, dt);
    this.advance(dt);
    this.phase += this.vx * dt * TAU / 92;
    const m = h.mode;
    const wantLie = m === 'rest' && h.modeTime > this.delay && Math.abs(this.vx) < 6 ? 1 : 0;
    this.lie = damp(this.lie, wantLie, 2.2, dt);
    this.dip = damp(this.dip, m === 'patrol' ? 1 : 0, 1.8, dt);
    this.mood = this.panic > 0.3 ? '😨' : this.lie > 0.6 ? '😴' : m === 'patrol' ? '👀' : null;
    this.emitDust(dt);
  }

  leg(ctx, hx, hy, ph, amp, front, color, lie) {
    const L = -hy, s = Math.sin(ph) * amp, lift = Math.max(0, Math.cos(ph)) * amp * 14 * (1 - lie);
    const fx = hx + s * L * 0.95 + lie * (front ? 22 : 6), fy = -lift;
    const kx = hx + (fx - hx) * 0.45 + (front ? 3 : -6) * (1 - lie), ky = hy + (fy - hy) * 0.5;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = css(color); ctx.lineWidth = front ? 11 : 12.5;
    ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(kx, ky); ctx.lineTo(fx, fy - 3); ctx.stroke();
    ctx.fillStyle = css(shade(color, 0.9));
    ell(ctx, fx + 3, fy - 2.5, 7.5, 4.6); ctx.fill();
  }

  render(ctx) {
    const t = this.t, lie = this.lie, dip = this.dip, col = this.col, male = this.male;
    const sp = clamp(Math.abs(this.vx) / 34, 0, 1.6), mv = Math.min(sp, 1.2);
    const amp = 0.5 * mv * (1 - lie);
    const by = lerp(-46, -22, lie) + Math.sin(this.phase * 2) * 1.5 * mv + Math.sin(t * 1.9) * 1.1 * lie;
    const far = shade(col, 0.76), belly = [240, 214, 164];

    ctx.fillStyle = 'rgba(0,0,0,0.24)'; ell(ctx, 4, 2, 68, 7); ctx.fill();

    // tail (behind body) — swishes, hangs lower when lying
    const sw = Math.sin(t * 2.1 + this.phase) * 9;
    const tx = -88 + sw * 0.3, ty = by + lerp(-10, 12, lie) + sw * 0.35;
    ctx.strokeStyle = css(col); ctx.lineWidth = 5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-52, by - 2); ctx.bezierCurveTo(-68, by - 8, -78 + sw * 0.2, by - 2, tx, ty); ctx.stroke();
    ctx.fillStyle = 'rgb(86,52,28)'; ell(ctx, tx - 2, ty + 1, 6, 8, 0.4 + sw * 0.03); ctx.fill();

    // far legs
    this.leg(ctx, -34, by + 13, this.phase + Math.PI, amp, false, far, lie);
    this.leg(ctx, 34, by + 13, this.phase, amp, true, far, lie);

    // body
    const bg = ctx.createLinearGradient(0, by - 22, 0, by + 22);
    bg.addColorStop(0, css(shade(col, 1.04))); bg.addColorStop(0.62, css(col)); bg.addColorStop(1, css(belly));
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.moveTo(-54, by);
    ctx.bezierCurveTo(-54, by - 20, -20, by - 22, 8, by - 20);
    ctx.bezierCurveTo(32, by - 19, 52, by - 14, 54, by + 4);
    ctx.bezierCurveTo(54, by + 20, 30, by + 22, 4, by + 20);
    ctx.bezierCurveTo(-24, by + 19, -54, by + 20, -54, by);
    ctx.fill();
    // subtle muscle shading
    ctx.fillStyle = 'rgba(120,70,20,0.13)';
    ell(ctx, -36, by + 2, 17, 13, -0.2); ctx.fill();
    ell(ctx, 30, by + 2, 13, 13, 0.2); ctx.fill();

    // near legs
    this.leg(ctx, -36, by + 13, this.phase, amp, false, col, lie);
    this.leg(ctx, 36, by + 13, this.phase + Math.PI, amp, true, col, lie);

    // head
    const hx = 58 + dip * 8, hy = by - 16 + dip * 18 - lie * 2 + Math.sin(this.phase * 2) * 1.2 * mv;
    ctx.strokeStyle = css(col); ctx.lineWidth = male ? 22 : 18;
    ctx.beginPath(); ctx.moveTo(30, by - 8); ctx.lineTo(hx - 4, hy + 2); ctx.stroke();
    if (male) { // mane: tufts around the head, sways with movement/wind
      const wind = this.world.weather.p.wind;
      ctx.fillStyle = 'rgb(84,48,22)';
      ctx.beginPath();
      for (let i = 0; i < 13; i++) {
        const a = (i / 13) * TAU, r = 23 + Math.sin(t * 2 + i * 1.7) * (1 + wind * 2);
        const cx = hx - 6 + Math.cos(a) * r, cy = hy + 3 + Math.sin(a) * r * 0.95;
        ctx.moveTo(cx + 13, cy); ctx.arc(cx, cy, 13, 0, TAU);
      }
      ctx.fill();
      ctx.fillStyle = 'rgb(128,76,32)'; ell(ctx, hx - 6, hy + 3, 23, 23); ctx.fill();
      ctx.fillStyle = 'rgb(150,92,40)'; ell(ctx, hx - 9, hy - 2, 15, 14); ctx.fill();
    }
    // face
    ctx.fillStyle = css(col); ell(ctx, hx, hy, 14.5, 12.5); ctx.fill();
    ctx.fillStyle = 'rgb(242,218,172)'; ell(ctx, hx + 11, hy + 4, 9.5, 7.2); ctx.fill();
    ctx.fillStyle = 'rgb(60,34,26)';
    ctx.beginPath(); ctx.moveTo(hx + 17, hy - 0.5); ctx.lineTo(hx + 22.5, hy + 1.5); ctx.lineTo(hx + 18, hy + 4.5); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(60,34,26,0.7)'; ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.moveTo(hx + 19, hy + 4.5); ctx.lineTo(hx + 17, hy + 8.5); ctx.stroke();
    // ears
    ctx.fillStyle = male ? 'rgb(100,60,26)' : css(shade(col, 0.82));
    ell(ctx, hx - 7, hy - 11, 5, 5.2); ctx.fill(); ell(ctx, hx + 3, hy - 12, 5, 5.2); ctx.fill();
    ctx.fillStyle = 'rgb(230,170,150)'; ell(ctx, hx - 7, hy - 11, 2.4, 2.8); ctx.fill();
    // eye (closes when resting / blinking)
    const closed = lie > 0.85 || (t % 4.7) < 0.12;
    if (closed) { ctx.strokeStyle = 'rgb(50,30,20)'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(hx + 3, hy - 3); ctx.lineTo(hx + 9, hy - 2.5); ctx.stroke(); }
    else { ctx.fillStyle = 'rgb(255,214,100)'; ell(ctx, hx + 6, hy - 3, 2.8, 2.3); ctx.fill(); ctx.fillStyle = '#1a0f08'; ell(ctx, hx + 6.6, hy - 3, 1.2, 1.5); ctx.fill(); }
  }
}

/* ==========================================================================
 * Elephant
 * ========================================================================== */
class Elephant extends Animal {
  constructor(world, o) {
    super(world, Object.assign({ kind: 'elephant' }, o));
    this.hbL = -100; this.hbR = 195; // includes the forward-curled trunk
    this.height = 160; this.speedCap = 70; this.dustSize = 1.6;
    this.tusks = o.tusks !== false;
    this.th0 = 1.5; this.curl = -0.95; this.headRot = 0;
    this.drinking = false; this.raising = false; this.drinkT = 0; this.sprayT = 0; this.cycFlag = 0;
  }

  update(dt) {
    this.updateCommon(dt);
    const h = this.herd, w = this.world, s = this.scale;
    const target = h.followVel(this) * (1 + this.panic * 0.35);
    this.vx = damp(this.vx, target, 1.8, dt);
    this.advance(dt);
    this.phase += this.vx * dt * TAU / 88;
    const m = h.mode, t = this.t;
    const mv = Math.min(Math.abs(this.vx) / 26, 1.2);
    const active = h.modeTime > this.delay;
    this.drinking = m === 'drink' && active;
    this.raising = m === 'trumpet' && h.modeTime > this.delay * 0.5;

    // --- trunk pose targets (absolute angles; 0 = forward, π/2 = straight down) ---
    let th0 = 1.5 + Math.sin(t * 1.4) * 0.08 + Math.sin(this.phase) * 0.05 * mv, curl = -0.95, hr = Math.sin(t * 0.9) * 0.02;
    if (this.raising) { th0 = -1.2 + Math.sin(t * 5) * 0.07; curl = 0.95; hr = -0.26; }
    else if (this.drinking) {
      this.drinkT += dt;
      const c = (this.drinkT * 0.34) % 1;
      if (c < 0.55) { th0 = 1.2; curl = 0.1; hr = 0.17; } // trunk in the water
      else if (c < 0.8) { th0 = 0.95; curl = 2.5; hr = 0.04; } // curled up to the mouth
      else { th0 = 1.2; curl = 0.1; hr = 0.17; }
      // ripples while the trunk is in the water; droplets when it lifts
      if (c > 0.12 && c < 0.5 && Math.random() < dt * 2.2) w.particles.spawnRipple(this.x + 146 * s, this.y - 1 * s, 26 * s);
      if (c >= 0.55 && this.cycFlag === 0) { this.cycFlag = 1; for (let i = 0; i < 4; i++) w.particles.spawnDrop(this.x + 140 * s, this.y - 14 * s, rand(-10, 30), rand(-120, -60), this.y); }
      if (c < 0.55) this.cycFlag = 0;
    } else if (m === 'idle') { th0 = 1.42 + Math.sin(t * 1.1) * 0.1; curl = -0.7; }
    else this.drinkT = 0;
    this.th0 = damp(this.th0, th0, 5, dt);
    this.curl = damp(this.curl, curl, 5, dt);
    this.headRot = damp(this.headRot, hr, 4, dt);

    // trumpeting sprays water when wet, dust when dry
    if (this.raising) {
      this.sprayT -= dt;
      if (this.sprayT <= 0) {
        this.sprayT = 0.09;
        const wetty = w.weather.p.rain > 100 || w.season.wet > 0.5;
        const tx = this.x + 164 * s, ty = this.y - 176 * s;
        if (wetty) w.particles.spawnDrop(tx, ty, rand(20, 90), rand(-170, -90), this.y);
        else w.particles.spawnDust(tx, ty, rand(10, 50), rand(-40, -10), rand(3, 6) * s, 0.9, 0.3 * w.dustFactor);
      }
    }
    // wading in the pond while drinking
    if (this.drinking && Math.random() < dt * 0.7) w.particles.spawnRipple(this.x + rand(-40, 40) * s, this.y, 34 * s);

    this.mood = this.panic > 0.3 ? '😨' : this.drinking ? '💧' : this.raising ? '📣' : m === 'idle' ? '😌' : null;
    this.emitDust(dt);
  }

  leg(ctx, hx, hy, ph, amp, color, w) {
    const L = -hy, s = Math.sin(ph) * amp, lift = Math.max(0, Math.cos(ph)) * amp * 22;
    const fx = hx + s * L, fy = -lift;
    ctx.strokeStyle = css(color); ctx.lineWidth = w; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(fx + (fx - hx) * 0.05, fy - 6); ctx.stroke();
    ctx.fillStyle = css(shade(color, 0.86)); ell(ctx, fx + 1, fy - 4, w * 0.62, 7); ctx.fill();
    ctx.fillStyle = 'rgb(226,214,190)';
    for (let i = 0; i < 3; i++) { ell(ctx, fx - w * 0.3 + i * w * 0.3, fy - 2.5, 2.8, 2.2); ctx.fill(); }
  }

  render(ctx) {
    const t = this.t, mv = Math.min(Math.abs(this.vx) / 26, 1.2), amp = 0.2 * mv;
    const bob = Math.sin(this.phase * 2) * 1.7 * mv + Math.sin(t * 1.2) * 0.6;
    const skin = [146, 148, 156], dark = shade(skin, 0.8), light = [176, 177, 184];

    ctx.fillStyle = 'rgba(0,0,0,0.27)'; ell(ctx, 8, 2, 116, 10); ctx.fill();
    // far legs (left side): RL, FL
    this.leg(ctx, -58, -62, this.phase + Math.PI, amp, dark, 29);
    this.leg(ctx, 52, -62, this.phase + Math.PI * 1.5, amp, dark, 27);

    // tail
    const tsw = Math.sin(t * 1.9 + this.phase) * 5;
    ctx.strokeStyle = css(shade(skin, 0.85)); ctx.lineWidth = 4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-84, -96 + bob); ctx.quadraticCurveTo(-98 + tsw * 0.3, -78, -96 + tsw, -52); ctx.stroke();
    ctx.fillStyle = 'rgb(70,70,78)'; ell(ctx, -96 + tsw, -49, 3.5, 7); ctx.fill();

    ctx.save();
    ctx.translate(0, bob);
    // body
    const bg = ctx.createLinearGradient(0, -148, 0, -40);
    bg.addColorStop(0, css(light)); bg.addColorStop(0.45, css(skin)); bg.addColorStop(1, css(dark));
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.moveTo(-88, -92);
    ctx.bezierCurveTo(-92, -132, -40, -148, 10, -146);
    ctx.bezierCurveTo(50, -146, 80, -142, 94, -120);
    ctx.bezierCurveTo(102, -96, 92, -58, 70, -46);
    ctx.bezierCurveTo(30, -38, -50, -38, -76, -50);
    ctx.bezierCurveTo(-92, -60, -94, -80, -88, -92);
    ctx.fill();
    // skin wrinkles
    ctx.strokeStyle = 'rgba(40,40,52,0.2)'; ctx.lineWidth = 1.3;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) { const x = -70 + i * 22; ctx.moveTo(x, -128 + (i % 2) * 8); ctx.quadraticCurveTo(x + 8, -108, x + 2, -84 + (i % 3) * 6); }
    ctx.stroke();
    ctx.restore();

    // near legs (right side): RR, FR
    this.leg(ctx, -60, -62, this.phase, amp, skin, 30);
    this.leg(ctx, 56, -62, this.phase + Math.PI * 0.5, amp, skin, 28);

    ctx.save();
    ctx.translate(0, bob);
    // ear (flaps; flares wide while trumpeting)
    const flare = this.raising ? 0.4 : 0;
    const flap = Math.sin(t * (this.raising ? 5 : 1.7) + 1) * (this.raising ? 0.08 : 0.1) + flare + Math.sin(this.phase) * 0.04 * mv;
    ctx.save();
    ctx.translate(66, -126); ctx.rotate(flap);
    ctx.fillStyle = css(shade(skin, 0.9));
    ctx.beginPath(); ctx.moveTo(0, -6); ctx.bezierCurveTo(-36, -36, -76, -12, -66, 32); ctx.bezierCurveTo(-58, 66, -14, 68, 4, 34); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgb(188,156,158)';
    ctx.beginPath(); ctx.moveTo(-6, 2); ctx.bezierCurveTo(-34, -22, -62, -4, -54, 28); ctx.bezierCurveTo(-48, 54, -16, 54, -2, 28); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(70,50,56,0.35)'; ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.moveTo(-10, 4); ctx.quadraticCurveTo(-30, 20, -22, 46); ctx.moveTo(-26, 0); ctx.quadraticCurveTo(-46, 16, -40, 38); ctx.stroke();
    ctx.restore();

    // head + trunk + tusks share one joint so they tilt together
    ctx.save();
    ctx.translate(78, -100); ctx.rotate(this.headRot);
    ctx.fillStyle = css(skin); ell(ctx, 28, -2, 37, 40); ctx.fill();
    ctx.fillStyle = css(light); ell(ctx, 22, -26, 27, 20); ctx.fill();
    ctx.fillStyle = css(shade(skin, 0.92)); ell(ctx, 52, 8, 14, 22, -0.1); ctx.fill();
    // eye
    ctx.fillStyle = 'rgb(30,24,24)'; ell(ctx, 41, -12, 2.8, 2.8); ctx.fill();
    ctx.strokeStyle = 'rgba(30,24,24,0.6)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(37, -16); ctx.quadraticCurveTo(41, -19, 46, -15); ctx.stroke();
    // tusks
    if (this.tusks) {
      ctx.strokeStyle = 'rgb(240,232,208)'; ctx.lineWidth = 6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(44, 16); ctx.quadraticCurveTo(66, 42, 84, 22); ctx.stroke();
    }
    // trunk: tapered chain of segments
    const N = 9, segL = 10, hr = this.headRot;
    let px = 56, py = 8;
    ctx.lineCap = 'round';
    const pts = this._tp || (this._tp = new Float32Array(2 * (N + 1)));
    pts[0] = px; pts[1] = py;
    for (let i = 0; i < N; i++) {
      const k = i / (N - 1);
      const ang = this.th0 + this.curl * Math.pow(k, 1.2) + Math.sin(t * 2.2 - k * 3) * 0.07 * k - hr;
      px += Math.cos(ang) * segL; py += Math.sin(ang) * segL;
      pts[2 * i + 2] = px; pts[2 * i + 3] = py;
    }
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < N; i++) {
        const k = i / (N - 1);
        ctx.strokeStyle = pass ? 'rgba(206,208,216,0.38)' : css(skin);
        ctx.lineWidth = pass ? lerp(6, 2, k) : lerp(21, 8, k);
        ctx.beginPath(); ctx.moveTo(pts[2 * i], pts[2 * i + 1] - (pass ? 3.5 * (1 - k) : 0)); ctx.lineTo(pts[2 * i + 2], pts[2 * i + 3] - (pass ? 3.5 * (1 - k) : 0)); ctx.stroke();
      }
    }
    // trunk rings
    ctx.strokeStyle = 'rgba(40,40,52,0.2)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < N; i += 2) { const k = i / (N - 1), r = lerp(10, 4, k); ctx.moveTo(pts[2 * i] - r * 0.4, pts[2 * i + 1] - r); ctx.lineTo(pts[2 * i] + r * 0.4, pts[2 * i + 1] + r); }
    ctx.stroke();
    ctx.restore();
    ctx.restore();
  }
}

/* ==========================================================================
 * Leopard — solitary state machine:
 *   walk · stalk (low, stealthy) · sprint · approach → climb → perch → descend
 * Climbing uses a parametric path c∈[-0.2,1] along a real Tree object.
 * ========================================================================== */
class Leopard extends Animal {
  constructor(world, o) {
    super(world, Object.assign({ kind: 'leopard' }, o));
    this.hbL = -78; this.hbR = 66;
    this.height = 48; this.speedCap = 230; this.dustSize = 0.8;
    this.state = 'walk'; this.timer = rand(3, 7);
    this.crouch = 0; this.gal = 0; this.lie = 0; this.tailHang = 0;
    this.legAmp = 0.5; this.rot = 0; this.shadowA = 1;
    this.tree = null; this.c = 0; this.up = true; this.cool = rand(5, 15);
    // fixed rosette pattern
    const rng = mulberry32(o.seed || 3);
    this.spots = [];
    for (let i = 0; i < 30; i++) this.spots.push([-42 + rng() * 80, -10 + rng() * 20, 2.6 + rng() * 2.2, rng() * TAU]);
    this.col = [228, 180, 84];
  }

  /** While on the tree the leopard must be painted in FRONT of it, even though it is higher on screen. */
  get sortY() {
    const s = this.state;
    return this.tree && (s === 'climb' || s === 'perch' || s === 'descend') ? this.tree.baseY + 1 : this.y + 0.5;
  }

  findTree() {
    let best = null, bd = 1e9;
    for (const tr of this.world.env.trees) {
      if (tr.occupant) continue;
      const d = tr.x - 26 * tr.scale - this.x;
      if (d > 90 && d < 700 && d < bd) { bd = d; best = tr; }
    }
    return best;
  }

  pickNext() {
    const e = this.world.eco;
    const tree = this.cool <= 0 && e.panic < 0.3 ? this.findTree() : null;
    const m = weighted({ walk: 3, stalk: 3.2 * Math.min(e.activity + 0.3, 1.5), sprint: 1.4 * Math.min(e.activity, 1.6), climb: tree ? 2.4 * e.climb : 0 });
    if (m === 'climb') { this.tree = tree; this.state = 'approach'; this.laneOverride = tree.baseY / this.world.H + 0.0005; this.timer = 12; return; }
    this.state = m;
    this.timer = m === 'sprint' ? rand(2, 3.5) : rand(4, 9);
  }

  /** Parametric position along the climb: c<0 on the ground, 0..0.7 up the trunk, 0.7..1 onto the branch. */
  climbPose(c, up) {
    const tr = this.tree, s = tr.scale;
    const trunkX = tr.x + (up ? -6 : 6) * s, rotV = up ? -Math.PI / 2 : Math.PI / 2;
    if (c < 0) {
      const u = clamp(-c / 0.2, 0, 1), farX = up ? tr.x - 26 * s : tr.x + 32 * s;
      this.x = lerp(trunkX, farX, u); this.y = tr.baseY; this.rot = lerp(rotV, 0, u); this.lie = 0;
    } else if (c < 0.7) {
      const u = c / 0.7;
      this.x = trunkX; this.y = tr.baseY - u * 140 * s; this.rot = rotV; this.lie = 0;
    } else {
      const v = smooth((c - 0.7) / 0.3);
      this.x = lerp(trunkX, tr.x + 40 * s, v); this.y = tr.baseY - 140 * s; this.rot = lerp(rotV, 0, v); this.lie = v;
    }
  }

  update(dt) {
    const w = this.world, e = w.eco;
    this.updateCommon(dt);
    this.cool = Math.max(0, this.cool - dt);
    const mul = e.speed * (1 + this.panic * 0.5);
    let target = 0, crouch = 0, gal = 0.15;
    this.timer -= dt;
    const st = this.state;

    if (st === 'walk' || st === 'stalk' || st === 'sprint') {
      if (st === 'walk') target = 64 * mul;
      if (st === 'stalk') { target = 46 * mul; crouch = 1; gal = 0; }
      if (st === 'sprint') { target = 118 * mul; gal = 1; }
      if (this.panic > 0.4 && st !== 'sprint') { this.state = 'sprint'; this.timer = 3; }
      if (this.timer <= 0) this.pickNext();
    } else if (st === 'approach') {
      const tr = this.tree;
      if (!tr || (tr.occupant && tr.occupant !== this) || this.panic > 0.5 || this.timer <= 0) { this.state = 'walk'; this.timer = 4; this.laneOverride = null; this.tree = null; }
      else {
        const d = tr.x - 26 * tr.scale - this.x;
        if (d < 3 && Math.abs(this.y - tr.baseY) < 4) { // arrived → start climbing
          tr.occupant = this; this.state = 'climb'; this.c = -0.2; this.up = true;
          this.lockY = true; this.lockScale = tr.scale; this.vx = 0;
        } else {
          target = clamp(Math.max(d, 0) * 1.6, 16, 105) * mul; gal = 0.5;
          if (d < 0) target = 0;
        }
      }
    }

    if (this.state === 'climb' || this.state === 'perch' || this.state === 'descend') {
      this.tickClimb(dt);
    } else {
      this.vx = damp(this.vx, target, 2.4, dt);
      this.advance(dt);
    }

    // pose smoothing
    const climbing = this.state === 'climb' || this.state === 'descend';
    this.crouch = damp(this.crouch, crouch, 4, dt);
    this.gal = damp(this.gal, gal, 4, dt);
    const sp = Math.abs(this.vx);
    this.legAmp = climbing ? 0.45 : lerp(0.5, 0.88, this.gal) * clamp(sp / 40, 0, 1);
    const stride = lerp(92, 128, this.gal);
    if (climbing) this.phase += dt * 5.5; else this.phase += this.vx * dt * TAU / stride;
    const onGround = !(this.state === 'climb' || this.state === 'perch' || this.state === 'descend');
    this.shadowA = damp(this.shadowA, onGround ? 1 : 0, 6, dt);
    if (onGround) { this.rot = damp(this.rot, 0, 8, dt); this.lie = damp(this.lie, 0, 5, dt); }
    this.tailHang = damp(this.tailHang, this.state === 'perch' ? 1 : 0, 2, dt);

    switch (this.state) {
      case 'stalk': this.mood = '🐾'; break;
      case 'sprint': this.mood = '💨'; break;
      case 'approach': this.mood = '👀'; break;
      case 'climb': case 'descend': this.mood = '🌳'; break;
      case 'perch': this.mood = '😼'; break;
      default: this.mood = null;
    }
    if (this.panic > 0.3 && onGround) this.mood = '😨';
    this.emitDust(dt);
  }

  tickClimb(dt) {
    const w = this.world, e = w.eco, tr = this.tree;
    if (this.state === 'climb') {
      this.c += dt * 0.42;
      if (this.c >= 1) { this.c = 1; this.state = 'perch'; this.timer = rand(6, 12) * (0.7 + 0.3 * e.climb); }
      this.climbPose(this.c, true);
    } else if (this.state === 'perch') {
      this.climbPose(1, true);
      this.vx = 0;
      if (this.timer <= 0 || this.panic > 0.6) this.state = 'descend';
    } else { // descend
      this.c -= dt * 0.46;
      this.climbPose(this.c, false);
      if (this.c <= -0.2) { // back on the ground
        this.state = 'walk'; this.timer = rand(4, 8); this.lockY = false; this.lockScale = 0;
        this.laneOverride = null; tr.occupant = null; this.tree = null; this.cool = rand(25, 45); this.vx = 24;
        this.rot = 0;
      }
    }
  }

  render(ctx) {
    const t = this.t, cr = this.crouch, lie = this.lie, g = this.gal, col = this.col;
    const mv = clamp(Math.abs(this.vx) / 60, 0, 1.3);
    const climbing = this.state === 'climb' || this.state === 'descend';
    const amp = this.legAmp * (1 - lie);
    if (this.shadowA > 0.03) { ctx.fillStyle = `rgba(0,0,0,${0.25 * this.shadowA})`; ell(ctx, 0, 2, 56, 5.5); ctx.fill(); }
    if (cr > 0.3) ctx.globalAlpha = lerp(1, 0.9, cr); // stealth: slightly blends into grass
    if (this.rot) ctx.rotate(this.rot);
    // gallop arches the spine
    if (g > 0.5 && !climbing) ctx.rotate(Math.sin(this.phase) * 0.045 * g);

    const bound = smooth((g - 0.4) / 0.5);
    const by = lerp(-33, -17, Math.max(cr * 0.8, lie)) + (climbing ? 0 : Math.sin(this.phase * 2) * lerp(0.8, 2.6, g) * mv * (1 - lie));
    const far = shade(col, 0.78);

    // tail: trails and curls up; low when stalking; hangs down when perched
    {
      const hang = this.tailHang, N = 9, L = 8.4;
      let x = -44, y = by - 2;
      ctx.lineCap = 'round';
      for (let i = 0; i < N; i++) {
        const k = i / (N - 1);
        const wave = Math.sin(t * 3 - k * 3 + this.phase * 0.2) * (0.08 + 0.1 * g) * (1 - hang);
        const trail = Math.PI + lerp(0.18, 0.04, cr) + k * lerp(0.95, 0.25, cr) + wave;
        const down = 2.0 + k * 0.5 + Math.sin(t * 1.5 - k * 2) * 0.16 * k;
        const ang = lerp(trail, down, hang);
        const nx = x + Math.cos(ang) * L, ny = y + Math.sin(ang) * L;
        ctx.strokeStyle = i >= N - 2 ? 'rgb(50,30,16)' : css(col);
        ctx.lineWidth = lerp(5, 3.4, k);
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(nx, ny); ctx.stroke();
        if (i % 2 === 1 && i < N - 2) { ctx.strokeStyle = 'rgba(50,30,16,0.75)'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(x, y - 2); ctx.lineTo(x, y + 2); ctx.stroke(); }
        x = nx; y = ny;
      }
    }

    // legs: diagonal pairs when walking, bounding pairs when galloping
    const offFL = 0, offRR = lerp(0, Math.PI + 0.4, bound), offFR = lerp(Math.PI, 0.4, bound), offRL = Math.PI;
    this.leg(ctx, -33, by + 9, this.phase + offRL, amp, false, far, lie, cr);
    this.leg(ctx, 32, by + 9, this.phase + offFL, amp, true, far, lie, cr);

    // body (clip spots to its outline)
    const bg = ctx.createLinearGradient(0, by - 13, 0, by + 13);
    bg.addColorStop(0, css(shade(col, 1.04))); bg.addColorStop(0.65, css(col)); bg.addColorStop(1, 'rgb(246,226,176)');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.moveTo(-47, by);
    ctx.bezierCurveTo(-47, by - 13, -20, by - 14, 2, by - 13);
    ctx.bezierCurveTo(22, by - 13, 38, by - 11, 43, by - 2);
    ctx.bezierCurveTo(45, by + 10, 28, by + 13, 6, by + 13);
    ctx.bezierCurveTo(-18, by + 12, -47, by + 13, -47, by);
    ctx.fill();
    ctx.save(); ctx.clip();
    ctx.lineWidth = 1.7; ctx.strokeStyle = 'rgb(58,34,16)';
    for (let i = 0; i < this.spots.length; i++) {
      const s = this.spots[i];
      ctx.fillStyle = 'rgba(176,118,40,0.55)';
      ctx.beginPath(); ctx.arc(s[0], by + s[1], s[2] * 0.7, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(s[0], by + s[1], s[2], s[3], s[3] + TAU * 0.8); ctx.stroke();
    }
    ctx.restore();

    this.leg(ctx, -35, by + 9, this.phase + offRR, amp, false, col, lie, cr);
    this.leg(ctx, 34, by + 9, this.phase + offFR, amp, true, col, lie, cr);

    // head (lowered while stalking, resting on paws while perched)
    const hx = 48 + cr * 9 + lie * 4, hy = by - 5 + cr * 9 + lie * 5 + Math.sin(this.phase * 2) * 0.8 * mv;
    ctx.strokeStyle = css(col); ctx.lineWidth = 12; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(34, by - 4); ctx.lineTo(hx - 3, hy); ctx.stroke();
    ctx.fillStyle = css(col); ell(ctx, hx, hy, 11, 9.6); ctx.fill();
    ctx.fillStyle = 'rgb(244,224,176)'; ell(ctx, hx + 9, hy + 3.4, 7.2, 5.4); ctx.fill();
    ctx.fillStyle = 'rgb(58,34,16)';
    for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.arc(hx - 4 + i * 3.2, hy - 5 + (i % 2) * 2.5, 1, 0, TAU); ctx.fill(); }
    ell(ctx, hx + 15.2, hy + 1.5, 2.3, 1.8); ctx.fill();
    // ears
    ctx.fillStyle = css(shade(col, 0.85)); ell(ctx, hx - 5, hy - 9, 4.2, 4.4); ctx.fill(); ell(ctx, hx + 2.5, hy - 10, 4.2, 4.4); ctx.fill();
    ctx.fillStyle = 'rgb(40,24,14)'; ell(ctx, hx - 5, hy - 9, 2, 2.2); ctx.fill();
    // eye
    if (lie > 0.8 || (t % 5.3) < 0.1) { ctx.strokeStyle = 'rgb(40,24,14)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(hx + 2, hy - 3); ctx.lineTo(hx + 7, hy - 2.6); ctx.stroke(); }
    else { ctx.fillStyle = 'rgb(214,208,84)'; ell(ctx, hx + 4.5, hy - 2.8, 2.5, 1.9); ctx.fill(); ctx.fillStyle = '#111'; ell(ctx, hx + 5, hy - 2.8, 0.7, 1.6); ctx.fill(); }
    // whiskers
    ctx.strokeStyle = 'rgba(255,255,255,0.65)'; ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(hx + 11, hy + 3.5); ctx.lineTo(hx + 24, hy + 0.5);
    ctx.moveTo(hx + 11, hy + 5); ctx.lineTo(hx + 23, hy + 6);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  leg(ctx, hx, hy, ph, amp, front, color, lie, cr) {
    const L = -hy, s = Math.sin(ph) * amp, lift = Math.max(0, Math.cos(ph)) * amp * 10;
    const fx = hx + s * L * 0.95 + lie * (front ? 18 : 4), fy = -lift * (1 - lie);
    const kx = hx + (fx - hx) * 0.45 + (front ? 2.5 : -5) * (1 - lie) * (1 + cr), ky = hy + (fy - hy) * 0.5;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = css(color); ctx.lineWidth = front ? 6.4 : 7.4;
    ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(kx, ky); ctx.lineTo(fx, fy - 2); ctx.stroke();
    ctx.fillStyle = css(shade(color, 0.92)); ell(ctx, fx + 2, fy - 1.8, 5, 3.2); ctx.fill();
    ctx.fillStyle = 'rgba(58,34,16,0.8)'; ctx.beginPath(); ctx.arc(kx, ky, 1.3, 0, TAU); ctx.fill();
  }
}
