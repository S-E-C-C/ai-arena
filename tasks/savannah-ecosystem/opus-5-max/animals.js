/* =====================================================================
 * animals.js — Wildlife: Lion, Elephant, Leopard (+ AnimalManager)
 * ---------------------------------------------------------------------
 * Every animal is a small state machine on top of a shared locomotion
 * core. All art is procedural Canvas 2D path work drawn in "animal units"
 * (1 unit = 1 px at scale 1, origin at the feet, +x = facing direction),
 * so a single transform handles depth scaling.
 *
 * Behaviour is driven by three inputs:
 *   season.t   0 = dry  .. 1 = wet
 *   weather.v  severity / precipitation / tornado strength
 *   neighbours herd cohesion & solitary separation
 * See BEHAVIOUR NOTES above each species for the real-world basis.
 * ===================================================================== */
(function (global) {
  'use strict';
  const S = global.SAV;
  const {
    TAU, clamp, lerp, saturate, smoothstep, rand, randInt, chance, pick, approach,
    wrapDelta, Rng, fillEllipse, fillCircle, mixStr, PK,
  } = S;

  /* ------------------------------------------------------------------ *
   * 2-bone IK — gives real knee/elbow bending instead of sine-wiggle.
   * ------------------------------------------------------------------ */
  function ik2(ctx, hx, hy, tx, ty, l1, l2, bend, w, col, footR, footCol) {
    let dx = tx - hx, dy = ty - hy;
    let d = Math.sqrt(dx * dx + dy * dy);
    const maxD = (l1 + l2) * 0.998;
    if (d > maxD) { const k = maxD / d; dx *= k; dy *= k; d = maxD; tx = hx + dx; ty = hy + dy; }
    if (d < 1e-3) d = 1e-3;
    const base = Math.atan2(dy, dx);
    const cosA = clamp((d * d + l1 * l1 - l2 * l2) / (2 * d * l1), -1, 1);
    const ang = base + bend * Math.acos(cosA);
    const kx = hx + Math.cos(ang) * l1, ky = hy + Math.sin(ang) * l1;
    ctx.strokeStyle = col;
    ctx.lineCap = 'round';
    ctx.lineWidth = w;
    ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(kx, ky); ctx.stroke();
    ctx.lineWidth = w * 0.76;
    ctx.beginPath(); ctx.moveTo(kx, ky); ctx.lineTo(tx, ty); ctx.stroke();
    if (footR) {
      ctx.fillStyle = footCol || col;
      fillEllipse(ctx, tx, ty, footR, footR * 0.66);
    }
  }

  /**
   * Walk-cycle foot target in animal-local space (y is negative = up).
   * Stance half of the cycle keeps the foot planted on the ground line,
   * the swing half arcs it up and forward — that contact/release is what
   * sells the gait far more than swinging the limb angles directly.
   */
  function footCycle(ph, stride, lift, out) {
    const s = Math.sin(ph), c = Math.cos(ph);
    out.x = s * stride;
    out.y = c > 0 ? -c * lift : 0;
    return out;
  }
  const _ft = { x: 0, y: 0 };

  /**
   * States that own their exit transition. think() must never interrupt
   * them or multi-step sequences (walk to water -> drink -> spray) would
   * be cut off before they finish.
   */
  const SELF_MANAGED = {
    flee: 1, alert: 1, roar: 1, sprint: 1,
    approachWater: 1, drink: 1, spray: 1, trumpet: 1,
    climb: 1, perch: 1, descend: 1,
  };

  /* ------------------------------------------------------------------ *
   * Mood / state badge — tiny vector glyphs, no font dependency.
   * ------------------------------------------------------------------ */
  const MOODS = {
    rest: '#8fb3d9', drink: '#58b7d8', alert: '#ffd24d', flee: '#ff8a5c',
    climb: '#9ad46a', roar: '#ff9d57', feed: '#a8d06a', spray: '#79cfe8',
    cold: '#bfe3f5', play: '#ff9fc0', dust: '#d8b483', patrol: '#cfd8e3',
  };
  function drawMood(ctx, x, y, s, kind, a) {
    if (a <= 0.02) return;
    const col = MOODS[kind] || '#cfd8e3';
    const r = 7.5 * s;
    ctx.save();
    ctx.globalAlpha = a;
    // bubble
    ctx.fillStyle = 'rgba(14,18,26,0.55)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.moveTo(x - r * 0.4, y + r * 0.85);
    ctx.lineTo(x + r * 0.1, y + r * 1.5);
    ctx.lineTo(x + r * 0.42, y + r * 0.8);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = col;
    ctx.lineWidth = Math.max(0.6, 0.9 * s);
    ctx.globalAlpha = a * 0.9;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
    // glyph
    ctx.strokeStyle = col; ctx.fillStyle = col;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(0.7, 1.1 * s);
    const u = r * 0.52;
    ctx.beginPath();
    switch (kind) {
      case 'rest': // zZ
        ctx.moveTo(x - u, y - u * 0.7); ctx.lineTo(x + u * 0.1, y - u * 0.7);
        ctx.lineTo(x - u, y + u * 0.5); ctx.lineTo(x + u * 0.2, y + u * 0.5);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x + u * 0.5, y - u * 1.1); ctx.lineTo(x + u * 1.2, y - u * 1.1);
        ctx.lineTo(x + u * 0.5, y - u * 0.3); ctx.lineTo(x + u * 1.25, y - u * 0.3);
        ctx.stroke();
        break;
      case 'drink': case 'spray': // droplet
        ctx.moveTo(x, y - u * 1.2);
        ctx.quadraticCurveTo(x + u, y - u * 0.1, x + u * 0.55, y + u * 0.7);
        ctx.quadraticCurveTo(x, y + u * 1.3, x - u * 0.55, y + u * 0.7);
        ctx.quadraticCurveTo(x - u, y - u * 0.1, x, y - u * 1.2);
        ctx.fill();
        break;
      case 'alert': // !
        ctx.moveTo(x, y - u * 1.1); ctx.lineTo(x, y + u * 0.25); ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y + u * 0.85, Math.max(0.6, 0.85 * s), 0, TAU); ctx.fill();
        break;
      case 'flee': // » chevrons
        ctx.moveTo(x - u * 0.9, y - u * 0.8); ctx.lineTo(x - u * 0.1, y); ctx.lineTo(x - u * 0.9, y + u * 0.8);
        ctx.moveTo(x + u * 0.2, y - u * 0.8); ctx.lineTo(x + u, y); ctx.lineTo(x + u * 0.2, y + u * 0.8);
        ctx.stroke();
        break;
      case 'climb': // ^ up arrow
        ctx.moveTo(x - u * 0.8, y + u * 0.3); ctx.lineTo(x, y - u * 0.9); ctx.lineTo(x + u * 0.8, y + u * 0.3);
        ctx.moveTo(x, y - u * 0.9); ctx.lineTo(x, y + u * 1);
        ctx.stroke();
        break;
      case 'roar': // sound arcs
        for (let i = 1; i <= 3; i++) {
          ctx.moveTo(x - u * 0.9 + i * u * 0.1, y - u * 0.3 * i);
          ctx.arc(x - u * 1.1, y, u * 0.45 * i, -0.9, 0.9);
        }
        ctx.stroke();
        break;
      case 'feed': // grass tuft
        ctx.moveTo(x - u * 0.7, y + u); ctx.quadraticCurveTo(x - u * 0.5, y - u * 0.3, x - u * 0.1, y - u);
        ctx.moveTo(x, y + u); ctx.quadraticCurveTo(x + u * 0.1, y - u * 0.3, x + u * 0.3, y - u * 0.9);
        ctx.moveTo(x + u * 0.6, y + u); ctx.quadraticCurveTo(x + u * 0.9, y, x + u * 1.1, y - u * 0.5);
        ctx.stroke();
        break;
      case 'cold': // snowflake
        for (let i = 0; i < 3; i++) {
          const an = (i / 3) * Math.PI;
          ctx.moveTo(x - Math.cos(an) * u, y - Math.sin(an) * u);
          ctx.lineTo(x + Math.cos(an) * u, y + Math.sin(an) * u);
        }
        ctx.stroke();
        break;
      case 'play': // heart
        ctx.moveTo(x, y + u * 0.9);
        ctx.quadraticCurveTo(x - u * 1.3, y - u * 0.2, x - u * 0.45, y - u * 0.8);
        ctx.quadraticCurveTo(x, y - u * 1, x, y - u * 0.35);
        ctx.quadraticCurveTo(x, y - u, x + u * 0.45, y - u * 0.8);
        ctx.quadraticCurveTo(x + u * 1.3, y - u * 0.2, x, y + u * 0.9);
        ctx.fill();
        break;
      case 'dust': // swirl dots
        for (let i = 0; i < 4; i++) {
          const an = i * 1.5, rr = u * (0.3 + i * 0.22);
          ctx.moveTo(x + Math.cos(an) * rr, y + Math.sin(an) * rr);
          ctx.arc(x + Math.cos(an) * rr, y + Math.sin(an) * rr, Math.max(0.5, 0.6 * s), 0, TAU);
        }
        ctx.fill();
        break;
      default: // patrol — eye/dot
        ctx.arc(x, y, u * 0.5, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }

  /* ================================================================== *
   * Animal base class
   * ================================================================== */
  class Animal {
    constructor(opts) {
      this.species = 'animal';
      this.x = opts.x || 0;
      this.depth = opts.depth !== undefined ? opts.depth : 0.5;
      this.depthTarget = this.depth;
      this.y = 0;
      this.s = 1;                 // render scale (depth * species size)
      this.sizeMul = 1;
      this.cruise = 30;           // units/s at scale 1
      this.fleeMul = 2;
      this.vx = 0;
      this.state = 'walk';
      this.prevState = 'walk';
      this.stateT = 0;
      this.stateDur = rand(3, 7);
      this.legPhase = rand(TAU);
      this.breathPh = rand(TAU);
      this.tailPh = rand(TAU);
      this.earPh = rand(TAU);
      this.blinkT = rand(1, 6);
      this.blink = 0;
      this.mood = null; this.moodT = 0; this.moodDur = 1;
      this.fear = 0;
      this.restT = 0;             // 0 standing .. 1 lying down
      this.hitRadius = 24;
      this.bodyH = 30;
      this.wrapPad = 70;
      this.laps = 0;
      this.rng = new Rng(opts.seed || randInt(1, 99999));
      this.bob = 0;
      this.headTurn = 0;
      this.speedMul = 1;
    }

    setState(st, dur) {
      if (this.state === st) { this.stateDur = Math.max(this.stateDur, this.stateT + (dur || 1)); return; }
      this.prevState = this.state;
      this.state = st;
      this.stateT = 0;
      this.stateDur = dur || rand(2, 5);
      this.onEnterState(st);
    }
    onEnterState() {}
    /** True when the state machine should pick a new activity. */
    needsThink() {
      if (this.stateT < this.stateDur) return false;
      if (SELF_MANAGED[this.state]) {
        // watchdog: never let a self-managed state wedge the animal
        if (this.stateT > this.stateDur + 9) { this.setState('walk', rand(3, 6)); }
        return false;
      }
      return true;
    }
    setMood(kind, dur) {
      if (this.mood === kind && this.moodT < this.moodDur * 0.6) return;
      this.mood = kind; this.moodT = 0; this.moodDur = dur || 2.6;
    }

    /** Environment -> behaviour multipliers (shared across species). */
    envMods(world) {
      const v = world.weather.v;
      const st = world.env.season.t;        // 0 dry, 1 wet
      const sev = v.severity;
      const snow = v.precip === 'snow' ? v.rate : 0;
      return {
        // Wet season = plentiful water/forage => more roaming.
        // Storms add urgency; snow slows everything down.
        speed: 1 + st * 0.2 + sev * 0.4 - snow * 0.42,
        // Dry season concentrates animals and makes them conserve energy.
        rest: lerp(1.75, 0.65, st) * (1 - sev * 0.75) + snow * 0.5,
        group: lerp(1.6, 0.75, st) + sev * 0.7,
        action: lerp(0.8, 1.35, st) * (1 - sev * 0.3),
        sev, snow, seasonT: st,
      };
    }

    /** Shared locomotion + wrap + fear decay. Call from update(). */
    stepCommon(dt, world, speed) {
      const env = world.env;
      this.s = env.scaleAt(this.depth) * this.sizeMul;
      this.depth = approach(this.depth, this.depthTarget, 1.1, dt);
      this.y = env.laneY(this.depth);
      this.vx = approach(this.vx, speed * this.s, 3.2, dt);
      this.x += this.vx * dt;
      // seamless left<->right loop
      const pad = this.wrapPad * this.s;
      if (this.x > env.W + pad) { this.x = -pad; this.laps++; this.onWrap(world); }
      else if (this.x < -pad * 2) { this.x = env.W + pad; }
      this.legPhase += dt * (this.vx / Math.max(4, this.s * 7)) * 1.5;
      this.breathPh += dt * lerp(1.2, 2.6, saturate(this.vx / (this.cruise * this.s * 1.5)));
      this.tailPh += dt * (0.9 + this.fear * 2.2);
      this.earPh += dt * 1.4;
      this.stateT += dt;
      this.moodT += dt;
      this.fear = Math.max(0, this.fear - dt * 0.35);
      this.blinkT -= dt;
      if (this.blinkT <= 0) { this.blinkT = rand(2.2, 7); this.blink = 0.18; }
      if (this.blink > 0) this.blink -= dt;
      this.hitRadius = this.baseHit * this.s;
      this.bodyH = this.baseBodyH * this.s;
    }
    onWrap() {}

    /** Dodge sideways (in depth) rather than stopping or reversing. */
    dodge(awayFromDepth, env) {
      const dir = this.depth >= awayFromDepth ? 1 : -1;
      this.depthTarget = clamp(this.depth + dir * rand(0.18, 0.34), 0.06, 1);
    }

    /** Lightning / predator scare. Never stops the animal. */
    startle(x, power, world) {
      const env = world.env;
      const d = Math.abs(wrapDelta(this.x, x, env.W));
      const range = 340 * env.sceneScale;
      if (d > range) return;
      const f = (1 - d / range) * power;
      if (f < 0.12) return;
      this.fear = Math.min(1.4, this.fear + f);
      this.restT = 0;
      this.setState(f > 0.45 ? 'flee' : 'alert', f > 0.45 ? rand(1.6, 3) : rand(0.8, 1.6));
      this.setMood(f > 0.45 ? 'flee' : 'alert', 2.4);
      if (f > 0.4) this.dodge(this.depth + (x > this.x ? 0.2 : -0.2), env);
    }

    /** Tornado avoidance: speed up and change lane, keep heading right. */
    avoidTornado(dt, world) {
      const tor = world.weather.tornado;
      if (tor.strength < 0.22) return false;
      const env = world.env;
      const dx = wrapDelta(tor.x, this.x, env.W);
      const dist = Math.abs(dx);
      const danger = 260 * env.sceneScale;
      if (dist > danger) return false;
      const f = 1 - dist / danger;
      this.fear = Math.min(1.5, Math.max(this.fear, f * 1.25));
      this.restT = 0;
      if (f > 0.25) {
        this.setState('flee', 1.4);
        this.setMood('flee', 1.6);
        // veer out of the funnel's lane
        if (Math.abs(this.depth - tor.depth) < 0.3) this.dodge(tor.depth, env);
      }
      return true;
    }

    /* ---------------- shared art ---------------- */
    drawShadow(ctx, env, len, wid) {
      const a = 0.4 * env.shadowAlpha * (1 - this.restT * 0.3);
      if (a < 0.02) return;
      ctx.fillStyle = env.shadowColor;
      ctx.globalAlpha = a;
      fillEllipse(ctx, -len * 0.18, 1.2, len * (0.55 + this.restT * 0.12), wid * 0.42);
      ctx.globalAlpha = 1;
    }
    drawMoodBadge(ctx, env) {
      if (!this.mood || env.sceneScale < 0.5) return;
      const t = this.moodT / this.moodDur;
      if (t >= 1) { this.mood = null; return; }
      const a = Math.min(1, Math.min(t * 5, (1 - t) * 4));
      const s = Math.max(0.75, this.s * 0.95);
      drawMood(ctx, this.x + this.bodyLen * 0.3 * this.s,
        this.y - (this.baseBodyH + 20) * this.s - 4, s, this.mood, a * 0.95);
    }
  }

  /* ================================================================== *
   * LION — Panthera leo
   * ------------------------------------------------------------------ *
   * BEHAVIOUR NOTES
   *  - Lions are social: a pride walks as a loose group behind the
   *    dominant male/matriarch (formation offsets + cohesion steering).
   *  - They are famously inactive (~20 h/day resting), so the walk state
   *    is slow and rest is frequent — much more so in the dry season when
   *    energy conservation matters and shade is scarce (they bed down
   *    near acacias). Rain and storms push them to move/huddle instead.
   *  - Occasional roar: contact call that alerts the whole pride.
   * ================================================================== */
  class Lion extends Animal {
    constructor(opts) {
      super(opts);
      this.species = 'lion';
      this.role = opts.role || 'lioness';      // 'male' | 'lioness' | 'cub'
      this.male = this.role === 'male';
      this.cub = this.role === 'cub';
      this.sizeMul = this.cub ? 0.46 : this.male ? 1.06 : 0.95;
      this.cruise = this.cub ? 26 : 22;        // slow patrol pace
      this.fleeMul = 2.5;
      this.bodyLen = 46;
      this.baseHit = 26;
      this.baseBodyH = 34;
      this.formDX = opts.formDX || 0;
      this.formDD = opts.formDD || 0;
      this.pride = null;
      this.roarT = 0;
      this.restSpotX = null;
      // mane strands (male only) — generated once
      this.mane = [];
      if (this.male) {
        const n = 20;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * TAU;
          this.mane.push({ a, len: this.rng.range(7.5, 12.5), w: this.rng.range(2.2, 4.2), ph: this.rng.range(0, TAU) });
        }
      }
      this.spots = [];
      if (this.cub) for (let i = 0; i < 7; i++) this.spots.push({ u: this.rng.range(-0.7, 0.5), v: this.rng.range(-0.6, 0.2), r: this.rng.range(0.7, 1.4) });
    }

    think(world, m) {
      // Pride followers mirror the leader's big decisions (cohesion).
      const leader = this.pride && this.pride.leader;
      if (leader && leader !== this && leader.state === 'rest' && chance(0.78)) {
        this.setState('rest', rand(4, 9));
        return;
      }
      // Weighted activity choice. The rest weight swings hard with the
      // environment: dry + calm => long siestas (lions sleep ~20 h/day),
      // storms => keep moving, no lying down in the mud.
      const wRest = m.rest * (this.cub ? 0.45 : 1);
      const wRoar = this.cub ? 0 : 0.2 * (1 + (1 - m.seasonT) * 0.5);
      const wPlay = this.cub ? 1 : 0.05;
      const wWalk = 1.1;
      let r = Math.random() * (wRest + wRoar + wPlay + wWalk);
      if ((r -= wRest) < 0) this.setState('rest', rand(4, 11) * lerp(1.25, 0.85, m.seasonT));
      else if ((r -= wRoar) < 0) this.setState('roar', 2.6);
      else if ((r -= wPlay) < 0) this.setState('play', rand(2, 4));
      else this.setState('walk', rand(4, 9));
    }

    onEnterState(st) {
      if (st === 'roar') { this.roarT = 0; this.setMood('roar', 2.4); }
      else if (st === 'rest') this.setMood('rest', 4);
      else if (st === 'play') this.setMood('play', 3);
      else if (st === 'walk') this.setMood('patrol', 1.8);
    }

    update(dt, world) {
      const env = world.env, m = this.envMods(world);
      this.speedMul = m.speed;
      if (!this.avoidTornado(dt, world) && this.needsThink()) this.think(world, m);

      let speed = this.cruise * m.speed;
      const target = this.state === 'rest' ? 1 : 0;
      this.restT = approach(this.restT, target, this.state === 'rest' ? 1.6 : 3.4, dt);

      switch (this.state) {
        case 'rest':
          // Resting lions still drift a little so the loop never freezes.
          speed = this.cruise * 0.1 * (1 - this.restT * 0.75);
          break;
        case 'roar':
          this.roarT += dt;
          speed = this.cruise * 0.25;
          if (this.stateT > this.stateDur) this.setState('walk');
          if (this.roarT < dt * 2) {
            // the roar alerts the rest of the pride
            for (const a of world.animals.list) if (a !== this && a.species === 'lion') { a.setMood('alert', 1.6); a.fear = Math.max(a.fear, 0.2); }
          }
          break;
        case 'play':
          speed = this.cruise * (1.5 + Math.sin(this.stateT * 7) * 0.6);
          break;
        case 'alert':
          speed = this.cruise * 0.5;
          if (this.stateT > this.stateDur) this.setState('walk');
          break;
        case 'flee':
          speed = this.cruise * this.fleeMul * (0.75 + this.fear * 0.4);
          if (this.stateT > this.stateDur) this.setState(chance(0.5) ? 'alert' : 'walk');
          break;
        default:
          speed = this.cruise * m.speed;
      }

      /* ---- pride cohesion: hold a formation slot behind the leader ---- */
      const leader = this.pride && this.pride.leader;
      if (leader && leader !== this && this.state !== 'flee') {
        const wantX = leader.x - this.formDX * env.sceneScale * m.group * 0.8;
        const d = wrapDelta(this.x, wantX, env.W);
        speed *= clamp(1 + d / (90 * env.sceneScale), 0.42, 1.85);
        const wantD = clamp(leader.depth + this.formDD * lerp(1.5, 0.8, saturate(m.group - 0.8)), 0.08, 1);
        if (Math.abs(this.depthTarget - wantD) > 0.02) this.depthTarget = approach(this.depthTarget, wantD, 0.9, dt);
      } else if (leader === this || !leader) {
        // leader wanders between lanes slowly
        if (chance(dt * 0.1)) this.depthTarget = clamp(this.depth + rand(-0.22, 0.22), 0.1, 0.98);
      }

      // Dry-season siesta: bed down near a tree's shade when resting.
      if (this.state === 'rest' && m.seasonT < 0.5 && m.sev < 0.3) this.setMood('rest', 4);

      this.stepCommon(dt, world, speed);
      this.bob = Math.sin(this.legPhase * 2) * 0.8 * (1 - this.restT);
    }

    draw(ctx, world) {
      const env = world.env, G = env.grade;
      const s = this.s;
      const male = this.male, cub = this.cub;
      const coat = cub ? '#e3bd7c' : male ? '#d9a152' : '#d7a85f';
      const coatDark = mixStr(coat, '#6b3f1b', 0.42);
      const belly = mixStr(coat, '#f7e3b8', 0.55);
      const maneCol = '#6e3f18', maneLit = '#99612a';
      const rest = this.restT;

      ctx.save();
      ctx.translate(this.x, this.y);
      ctx.scale(s, s);
      this.drawShadow(ctx, env, this.bodyLen, 22);

      const drop = rest * 11;                        // lying down
      const bob = this.bob + Math.sin(this.breathPh) * 0.5 * (0.4 + rest);
      const bodyY = -24 + drop + bob;
      const sprint = saturate((Math.abs(this.vx) / s) / (this.cruise * 2.2));
      const stride = lerp(6, 11, sprint) * (1 - rest);
      const lift = lerp(3.2, 7, sprint) * (1 - rest);

      /* --- far side legs ------------------------------------------- */
      const legCol = G.css(coatDark, 0.92);
      const fh = { x: 13, y: bodyY + 3 }, hh = { x: -15, y: bodyY + 3 };
      const L1 = 10, L2 = 10.5;
      const ph = this.legPhase;
      const fold = rest;
      const drawLeg = (hip, phase, bend, col, lenMul) => {
        footCycle(phase, stride, lift, _ft);
        let tx = hip.x + _ft.x, ty = _ft.y;
        if (fold > 0.01) { // tuck under the body when lying
          tx = lerp(tx, hip.x + (bend > 0 ? 7 : -6), fold);
          ty = lerp(ty, -1.5, fold);
        }
        ik2(ctx, hip.x, hip.y, tx, ty, L1 * lenMul, L2 * lenMul, bend,
          3.4 * lenMul, col, 1.9, G.css(coatDark, 0.8));
      };
      drawLeg(fh, ph + Math.PI, 1, G.css(coatDark, 0.78), 1);
      drawLeg(hh, ph + Math.PI * 1.5, -1, G.css(coatDark, 0.78), 1);

      /* --- tail (whip chain) ---------------------------------------
       * Angles start near PI (straight back, barely dipping) and grow
       * past it so the tip curls upward — a lion's tail trails low but
       * never drags through the ground.                             */
      {
        const segs = 5, segL = 7.4;
        let tx = -20, ty = bodyY + 2, a = Math.PI * (rest > 0.5 ? 0.95 : 0.88);
        ctx.strokeStyle = G.css(coatDark, 0.95);
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(tx, ty);
        for (let i = 0; i < segs; i++) {
          a += Math.sin(this.tailPh * 1.8 - i * 0.75) * (0.14 + this.fear * 0.26) + (rest > 0.5 ? 0.1 : 0.06);
          tx += Math.cos(a) * segL; ty = Math.min(ty + Math.sin(a) * segL, 0.5);
          ctx.lineTo(tx, ty);
        }
        ctx.lineWidth = 2.2; ctx.stroke();
        ctx.fillStyle = G.css('#3f2510');
        fillEllipse(ctx, tx, ty, 2.6, 3.2, a);
      }

      /* --- body ---------------------------------------------------- */
      const bg = ctx.createLinearGradient(0, bodyY - 10, 0, bodyY + 12);
      bg.addColorStop(0, G.css(coat, 1.04));
      bg.addColorStop(0.62, G.css(coat));
      bg.addColorStop(1, G.css(belly, 0.98));
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.moveTo(19, bodyY - 1);
      ctx.quadraticCurveTo(16, bodyY - 9.5, 7, bodyY - 10.5);     // shoulder
      ctx.quadraticCurveTo(-6, bodyY - 11.5 - rest * 1.5, -15, bodyY - 9);  // back
      ctx.quadraticCurveTo(-22, bodyY - 7.5, -21.5, bodyY - 1);    // rump
      ctx.quadraticCurveTo(-21, bodyY + 6.5, -14, bodyY + 6.5);    // hind
      ctx.quadraticCurveTo(-2, bodyY + 8.5, 9, bodyY + 6);         // belly
      ctx.quadraticCurveTo(18, bodyY + 4.5, 19, bodyY - 1);
      ctx.closePath();
      ctx.fill();
      // haunch + shoulder shading
      ctx.fillStyle = G.rgba(coatDark, 0.18);
      fillEllipse(ctx, -15, bodyY - 1, 6.5, 7.5);
      fillEllipse(ctx, 11, bodyY - 2, 5.5, 6.5);
      if (cub) {
        ctx.fillStyle = G.rgba(coatDark, 0.26);
        for (const sp of this.spots) fillCircle(ctx, sp.u * 14, bodyY + sp.v * 7, sp.r);
      }

      /* --- head + neck --------------------------------------------- */
      const headX = 24 + (1 - rest) * 1.5 + this.headTurn;
      const headY = bodyY - (male ? 11 : 10) + rest * 7 + Math.sin(this.breathPh * 0.7) * 0.4;
      const roar = this.state === 'roar' ? saturate(Math.sin(this.stateT * 2.1) * 1.6) : 0;
      // neck
      ctx.fillStyle = G.css(coat, 1.01);
      ctx.beginPath();
      ctx.moveTo(10, bodyY - 9);
      ctx.quadraticCurveTo(18, bodyY - 11, headX - 2, headY + 4);
      ctx.lineTo(headX - 1, headY + 8);
      ctx.quadraticCurveTo(16, bodyY + 2, 9, bodyY + 2);
      ctx.closePath();
      ctx.fill();

      if (male) {
        // mane: two tonal rings of tapered strands
        for (let pass = 0; pass < 2; pass++) {
          ctx.fillStyle = G.css(pass ? maneLit : maneCol, pass ? 1 : 0.9);
          for (let i = 0; i < this.mane.length; i += 1) {
            const st2 = this.mane[i];
            const wob = Math.sin(env.time * 1.6 + st2.ph) * (0.06 + env.wind * 0.3);
            const a = st2.a + wob;
            const len = st2.len * (pass ? 0.74 : 1) * (1 + roar * 0.08);
            const w = st2.w * (pass ? 0.8 : 1);
            const cx = headX - 1.5, cy = headY + 1;
            ctx.beginPath();
            ctx.moveTo(cx + Math.cos(a - 0.1) * 4.5, cy + Math.sin(a - 0.1) * 4.5);
            ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
            ctx.lineTo(cx + Math.cos(a + 0.1) * 4.5, cy + Math.sin(a + 0.1) * 4.5);
            ctx.closePath();
            ctx.fill();
          }
        }
      }
      // ears
      const earFlick = Math.sin(this.earPh * 2.2) * 0.22;
      ctx.fillStyle = G.css(coatDark, 0.95);
      fillEllipse(ctx, headX - 4.5, headY - 5.2, 2.9, 2.4, -0.5 + earFlick);
      fillEllipse(ctx, headX + 1.5, headY - 6.2, 2.7, 2.2, -0.25 + earFlick);
      ctx.fillStyle = G.css('#eac79a', 0.95);
      fillEllipse(ctx, headX - 4.4, headY - 5, 1.4, 1.1, -0.5 + earFlick);
      // skull
      const hg = ctx.createLinearGradient(headX - 6, headY - 7, headX + 6, headY + 6);
      hg.addColorStop(0, G.css(coat, 1.07));
      hg.addColorStop(1, G.css(coat, 0.94));
      ctx.fillStyle = hg;
      fillEllipse(ctx, headX, headY, cub ? 6.2 : 6.6, cub ? 5.8 : 5.9);
      // muzzle
      ctx.fillStyle = G.css(belly, 1.02);
      fillEllipse(ctx, headX + 4.6, headY + 2.4 + roar * 0.6, 3.6, 2.9 + roar * 0.5);
      ctx.fillStyle = G.css('#8d5a2c');
      fillEllipse(ctx, headX + 7, headY + 1.2, 1.3, 1);
      // mouth / roar
      if (roar > 0.05) {
        ctx.fillStyle = '#6d2a2a';
        fillEllipse(ctx, headX + 5.4, headY + 3.8, 2.4 * roar + 0.6, 2.1 * roar + 0.4);
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.moveTo(headX + 4.2, headY + 2.9); ctx.lineTo(headX + 4.9, headY + 4.3); ctx.lineTo(headX + 5.4, headY + 2.9);
        ctx.closePath(); ctx.fill();
      }
      // eye
      const eyeOpen = this.state === 'rest' && this.restT > 0.6 ? 0.1 : (this.blink > 0 ? 0.25 : 1);
      ctx.fillStyle = '#2b1c0e';
      if (eyeOpen > 0.3) {
        fillEllipse(ctx, headX + 2.9, headY - 1, 1.15, 1.25 * eyeOpen);
        ctx.fillStyle = 'rgba(255,240,200,0.85)';
        fillCircle(ctx, headX + 3.2, headY - 1.4, 0.4);
      } else {
        ctx.strokeStyle = '#2b1c0e'; ctx.lineWidth = 0.7;
        ctx.beginPath(); ctx.moveTo(headX + 1.9, headY - 1); ctx.lineTo(headX + 3.9, headY - 1); ctx.stroke();
      }

      /* --- near side legs ----------------------------------------- */
      drawLeg(fh, ph, 1, legCol, 1);
      drawLeg(hh, ph + Math.PI * 0.5, -1, legCol, 1);

      /* --- roar sound rings --------------------------------------- */
      if (this.state === 'roar') {
        const t = (this.stateT % 1.1) / 1.1;
        ctx.strokeStyle = 'rgba(255,214,150,' + (0.4 * (1 - t)).toFixed(3) + ')';
        ctx.lineWidth = 1.2;
        for (let i = 0; i < 3; i++) {
          const r = 9 + t * 22 + i * 5;
          ctx.beginPath();
          ctx.arc(headX + 7, headY + 2, r, -0.75, 0.75);
          ctx.stroke();
        }
      }
      ctx.restore();
      this.drawMoodBadge(ctx, env);
    }
  }

  /* ================================================================== *
   * ELEPHANT — Loxodonta africana
   * ------------------------------------------------------------------ *
   * BEHAVIOUR NOTES
   *  - Matriarchal herds move in single file at a steady amble; the calf
   *    keeps station beside/behind its mother.
   *  - Water dominates their day. Dry season => long drinking bouts at
   *    the shrinking waterhole plus dust bathing to fight parasites and
   *    heat; wet season => mud/water spraying and more feeding.
   *  - The raised trunk ("periscope") is used to smell the air and to
   *    trumpet, which is also their storm reaction.
   * ================================================================== */
  class Elephant extends Animal {
    constructor(opts) {
      super(opts);
      this.species = 'elephant';
      this.role = opts.role || 'adult';          // matriarch | adult | calf
      this.calf = this.role === 'calf';
      this.sizeMul = this.calf ? 0.52 : this.role === 'matriarch' ? 1.08 : 0.97;
      this.cruise = 16;                           // slow amble
      this.fleeMul = 2.1;
      this.bodyLen = 68;
      this.baseHit = 40;
      this.baseBodyH = 58;
      this.formDX = opts.formDX || 0;
      this.formDD = opts.formDD || 0;
      this.herd = null;
      this.thirst = rand(0.2, 0.9);
      this.wrapPad = 85;
      // trunk: spring-damped segment chain
      this.trunkN = 8;
      this.trunkA = new Float32Array(this.trunkN);
      this.trunkV = new Float32Array(this.trunkN);
      for (let i = 0; i < this.trunkN; i++) this.trunkA[i] = 1.25;
      this.earPh = rand(TAU);
      this.sprayT = 0;
      this.wrinkles = [];
      for (let i = 0; i < 6; i++) this.wrinkles.push({ u: this.rng.range(-0.8, 0.6), v: this.rng.range(-0.5, 0.3), r: this.rng.range(3, 7) });
    }

    think(world, m) {
      const env = world.env;
      const leader = this.herd && this.herd.leader;
      if (leader && leader !== this && (leader.state === 'drink' || leader.state === 'feed')) {
        this.setState(leader.state === 'drink' && this.nearWater(env) ? 'drink' : 'feed', rand(3, 6));
        return;
      }
      // Thirst rises faster in the dry season / hot sun.
      const wantDrink = this.thirst > 0.55 && this.nearWater(env, 150);
      if (wantDrink) { this.setState('approachWater', 6); return; }
      const r = Math.random();
      if (r < 0.14 * m.action + (1 - m.seasonT) * 0.1) this.setState('dust', rand(2.5, 5));
      else if (r < 0.3) this.setState('feed', rand(3, 7));
      else if (r < 0.37) this.setState('trumpet', 2.6);
      else this.setState('walk', rand(5, 10));
    }

    nearWater(env, range) {
      const wh = env.waterhole;
      if (wh.level < 0.12) return false;
      return Math.abs(wrapDelta(this.x, wh.x, env.W)) < (range || wh.rx * 0.9);
    }

    onEnterState(st) {
      if (st === 'drink') this.setMood('drink', 4);
      else if (st === 'feed') this.setMood('feed', 3.5);
      else if (st === 'dust') this.setMood('dust', 3.5);
      else if (st === 'trumpet') this.setMood('spray', 2.6);
    }

    update(dt, world) {
      const env = world.env, m = this.envMods(world);
      this.speedMul = m.speed;
      // thirst: faster in dry season and in the sun
      this.thirst = clamp(this.thirst + dt * lerp(0.045, 0.016, m.seasonT) * (1 - m.sev * 0.4), 0, 1.3);

      if (!this.avoidTornado(dt, world) && this.needsThink()) this.think(world, m);

      let speed = this.cruise * m.speed;
      const wh = env.waterhole;

      switch (this.state) {
        case 'approachWater': {
          const d = wrapDelta(this.x, wh.x - wh.rx * 0.45, env.W);
          this.depthTarget = clamp(wh.depth + 0.12, 0.1, 1);
          speed = this.cruise * clamp(Math.abs(d) / 60, 0.3, 1.3) * m.speed;
          if (Math.abs(d) < 10 * env.sceneScale || this.stateT > this.stateDur) {
            this.setState('drink', rand(4, 9) * lerp(1.5, 0.9, m.seasonT));
          }
          break;
        }
        case 'drink':
          speed = this.cruise * 0.06;      // shuffles at the water's edge
          this.thirst = Math.max(0, this.thirst - dt * 0.28);
          if (chance(dt * 3)) env.addRipple(wh.x - wh.rx * 0.2 + rand(-8, 8), env.waterY + rand(-3, 3), 0.9);
          if (this.stateT > this.stateDur) this.setState(chance(0.5) ? 'spray' : 'walk', 3);
          break;
        case 'spray': {
          speed = this.cruise * 0.1;
          this.sprayT += dt;
          if (this.sprayT > 0.05) {
            this.sprayT = 0;
            const t = this.trunkTip();
            world.weather.emitWater(t.x, t.y, 2, env, 1.1);
          }
          this.setMood('spray', 2);
          if (this.stateT > this.stateDur) this.setState('walk');
          break;
        }
        case 'feed':
          speed = this.cruise * 0.3 * m.speed;
          if (chance(dt * 1.5)) this.setMood('feed', 3);
          break;
        case 'dust': {
          speed = this.cruise * 0.12;
          if (chance(dt * 14)) {
            const t = this.trunkTip();
            world.weather.emitDust(t.x, t.y, 2, env, 1);
          }
          break;
        }
        case 'trumpet':
          speed = this.cruise * 0.5;
          if (this.stateT > this.stateDur) this.setState('walk');
          break;
        case 'flee':
          speed = this.cruise * this.fleeMul * (0.8 + this.fear * 0.3);
          if (chance(dt * 1.2)) this.setMood('flee', 1.5);
          if (this.stateT > this.stateDur) this.setState('walk');
          break;
        case 'alert':
          speed = this.cruise * 0.7;
          if (this.stateT > this.stateDur) this.setState('walk');
          break;
      }

      // Storms: the herd bunches up and trumpets.
      if (m.sev > 0.6 && chance(dt * 0.25)) this.setMood('alert', 2);

      /* ---- single-file herd formation ---- */
      const leader = this.herd && this.herd.leader;
      if (leader && leader !== this && this.state !== 'flee' && this.state !== 'drink') {
        const wantX = leader.x - this.formDX * env.sceneScale * m.group * 0.75;
        const d = wrapDelta(this.x, wantX, env.W);
        speed *= clamp(1 + d / (100 * env.sceneScale), 0.4, 1.9);
        const wantD = clamp(leader.depth + this.formDD, 0.08, 1);
        this.depthTarget = approach(this.depthTarget, wantD, 0.8, dt);
      } else if ((leader === this || !leader) && this.state === 'walk') {
        if (chance(dt * 0.08)) this.depthTarget = clamp(this.depth + rand(-0.2, 0.2), 0.12, 0.95);
      }

      this.stepCommon(dt, world, speed);
      this.updateTrunk(dt, world);
      this.bob = Math.sin(this.legPhase * 2) * 0.9;
    }

    /** Spring-damped trunk; each state defines a target curvature. */
    updateTrunk(dt, world) {
      const n = this.trunkN;
      const st = this.state;
      const walkSwing = Math.sin(this.legPhase * 1.1) * 0.16;
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        let target;
        if (st === 'drink' || st === 'approachWater') {
          target = lerp(1.45, 1.62, t);                        // straight down into water
        } else if (st === 'trumpet' || st === 'spray') {
          target = lerp(1.1, -1.25, t * t);                    // S-curve raised high
        } else if (st === 'feed' || st === 'dust') {
          target = lerp(1.5, 1.72, t) + Math.sin(this.stateT * 4 + t * 2) * 0.08;
        } else if (st === 'flee') {
          target = lerp(1.2, 0.55, t) + Math.sin(this.stateT * 9 + t * 3) * 0.2;
        } else {
          target = lerp(1.28, 1.5, t) + walkSwing * (0.3 + t);  // relaxed sway
        }
        const k = 26, damp = 7.5;
        this.trunkV[i] += (target - this.trunkA[i]) * k * dt;
        this.trunkV[i] *= Math.exp(-damp * dt);
        this.trunkA[i] += this.trunkV[i] * dt;
      }
    }

    /** World-space trunk tip (used for water/dust emission). */
    trunkTip() {
      const s = this.s;
      const base = this.trunkBase();
      let x = base.x, y = base.y, segL = 5.4 * s;
      for (let i = 0; i < this.trunkN; i++) {
        const a = this.trunkA[i];
        x += Math.cos(a) * segL; y += Math.sin(a) * segL;
        segL *= 0.94;
      }
      return { x, y };
    }
    trunkBase() {
      const s = this.s;
      const bodyY = -44 + this.bob;
      return { x: this.x + 30 * s, y: this.y + (bodyY + 6) * s };
    }

    draw(ctx, world) {
      const env = world.env, G = env.grade;
      const s = this.s;
      // dusty in the dry season, dark & glossy when wet
      const wetSheen = saturate(env.wetness * 1.3 + (world.weather.v.precip === 'rain' ? 0.4 : 0));
      const hide = mixStr(mixStr('#9a9387', '#6f7682', wetSheen), '#b8a88c', (1 - env.season.t) * 0.45);
      const hideDark = mixStr(hide, '#3c4048', 0.45);
      const hideLit = mixStr(hide, '#e8e4dc', 0.3);

      ctx.save();
      ctx.translate(this.x, this.y);
      ctx.scale(s, s);
      this.drawShadow(ctx, env, this.bodyLen, 34);

      const bodyY = -44 + this.bob + Math.sin(this.breathPh * 0.6) * 0.6;
      const sprint = saturate((Math.abs(this.vx) / s) / (this.cruise * 2));
      const stride = lerp(7, 13, sprint);
      const lift = lerp(3, 7, sprint);
      const ph = this.legPhase;
      const legCol = G.css(hideDark, 0.9);

      /* --- far legs ------------------------------------------------ */
      const fh = { x: 19, y: bodyY + 14 }, hh = { x: -20, y: bodyY + 14 };
      const drawLeg = (hip, phase, bend, col) => {
        footCycle(phase, stride, lift, _ft);
        ik2(ctx, hip.x, hip.y, hip.x + _ft.x, _ft.y, 17, 17, bend, 9.5, col, 5.6, G.css(hideDark, 0.78));
      };
      drawLeg(fh, ph + Math.PI, 1, G.css(hideDark, 0.74));
      drawLeg(hh, ph + Math.PI * 1.5, -1, G.css(hideDark, 0.74));

      /* --- tail ---------------------------------------------------- */
      {
        const a = Math.PI * 0.62 + Math.sin(this.tailPh * 1.6) * 0.18;
        const tx = -26, ty = bodyY + 2;
        ctx.strokeStyle = legCol; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.quadraticCurveTo(tx - 3, ty + 10, tx - 2 + Math.cos(a) * 4, ty + 20);
        ctx.stroke();
        ctx.fillStyle = G.css('#2f3238');
        fillEllipse(ctx, tx - 2 + Math.cos(a) * 4, ty + 22, 1.7, 3);
      }

      /* --- body ---------------------------------------------------- */
      const bg = ctx.createLinearGradient(0, bodyY - 18, 0, bodyY + 18);
      bg.addColorStop(0, G.css(hideLit, 1.02));
      bg.addColorStop(0.5, G.css(hide));
      bg.addColorStop(1, G.css(hideDark, 1.05));
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.moveTo(26, bodyY - 6);
      ctx.quadraticCurveTo(24, bodyY - 19, 10, bodyY - 20);       // shoulder hump
      ctx.quadraticCurveTo(-4, bodyY - 21, -16, bodyY - 17);      // back
      ctx.quadraticCurveTo(-27, bodyY - 13, -27, bodyY - 2);      // rump
      ctx.quadraticCurveTo(-27, bodyY + 13, -18, bodyY + 15);
      ctx.quadraticCurveTo(0, bodyY + 19, 16, bodyY + 15);        // belly
      ctx.quadraticCurveTo(27, bodyY + 12, 26, bodyY - 6);
      ctx.closePath();
      ctx.fill();
      // wrinkles
      ctx.strokeStyle = G.rgba(hideDark, 0.3);
      ctx.lineWidth = 0.8;
      for (const w of this.wrinkles) {
        ctx.beginPath();
        ctx.arc(w.u * 20, bodyY + w.v * 14, w.r, -0.6, 0.9);
        ctx.stroke();
      }
      // dusty back coating (dry season)
      const dusty = (1 - env.season.t) * 0.35;
      if (dusty > 0.03) {
        ctx.fillStyle = G.rgba('#cbb38a', dusty.toFixed(3));
        ctx.beginPath();
        ctx.moveTo(14, bodyY - 19);
        ctx.quadraticCurveTo(-4, bodyY - 22, -20, bodyY - 15);
        ctx.quadraticCurveTo(-6, bodyY - 12, 12, bodyY - 14);
        ctx.closePath();
        ctx.fill();
      }

      /* --- head ---------------------------------------------------- */
      const headX = 32, headY = bodyY - 10;
      ctx.fillStyle = G.css(hide, 1.03);
      ctx.beginPath();
      ctx.moveTo(headX - 8, headY - 9);
      ctx.quadraticCurveTo(headX + 3, headY - 14, headX + 9, headY - 6);  // domed forehead
      ctx.quadraticCurveTo(headX + 13, headY + 4, headX + 7, headY + 12);
      ctx.quadraticCurveTo(headX - 2, headY + 16, headX - 9, headY + 9);
      ctx.closePath();
      ctx.fill();

      /* --- ear (flapping; thermoregulation) ------------------------ */
      const flap = Math.sin(this.earPh * 1.9) * 0.5 + 0.5;       // 0..1
      const flapAmt = lerp(0.55, 1, flap) * (1 + this.fear * 0.25);
      ctx.save();
      ctx.translate(headX - 7, headY - 4);
      ctx.rotate(-0.12 + flap * 0.14);
      ctx.scale(lerp(0.72, 1.06, flapAmt), 1);
      const eg = ctx.createRadialGradient(-2, 2, 1, 0, 2, 18);
      eg.addColorStop(0, G.css(hideDark, 1.05));
      eg.addColorStop(1, G.css(hide, 0.92));
      ctx.fillStyle = eg;
      ctx.beginPath();
      ctx.moveTo(2, -8);
      ctx.quadraticCurveTo(-18, -9, -17, 6);
      ctx.quadraticCurveTo(-16, 20, -2, 17);
      ctx.quadraticCurveTo(5, 12, 4, -6);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = G.rgba(hideDark, 0.35);
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(0, -4); ctx.quadraticCurveTo(-10, 2, -8, 13);
      ctx.stroke();
      ctx.restore();

      // eye
      const eo = this.blink > 0 ? 0.2 : 1;
      ctx.fillStyle = '#2a2520';
      fillEllipse(ctx, headX + 5.5, headY - 2, 1.25, 1.3 * eo);
      if (eo > 0.5) { ctx.fillStyle = 'rgba(255,245,220,0.8)'; fillCircle(ctx, headX + 5.8, headY - 2.4, 0.42); }

      /* --- tusks --------------------------------------------------- */
      if (!this.calf) {
        ctx.strokeStyle = G.css('#f0e6cf', 1.02);
        ctx.lineCap = 'round';
        ctx.lineWidth = 2.6;
        for (let i = 0; i < 2; i++) {
          const ox = i ? 1.5 : -1.2, oy = i ? 0 : 1;
          ctx.beginPath();
          ctx.moveTo(headX + 5 + ox, headY + 9 + oy);
          ctx.quadraticCurveTo(headX + 12 + ox, headY + 14 + oy, headX + 14 + ox, headY + 8 + oy);
          ctx.stroke();
        }
      }

      /* --- trunk (tapered segment chain) --------------------------- */
      {
        let x = headX - 1, y = headY + 10, segL = 5.4;
        ctx.lineCap = 'round';
        ctx.strokeStyle = G.css(hide, 0.99);
        for (let i = 0; i < this.trunkN; i++) {
          const a = this.trunkA[i];
          const nx = x + Math.cos(a) * segL, ny = y + Math.sin(a) * segL;
          ctx.lineWidth = lerp(7.2, 2.1, i / (this.trunkN - 1));
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(nx, ny); ctx.stroke();
          // ridge highlight
          if (i % 2 === 0) {
            ctx.strokeStyle = G.rgba(hideLit, 0.25);
            ctx.lineWidth = lerp(2.4, 0.8, i / (this.trunkN - 1));
            ctx.beginPath(); ctx.moveTo(x, y - 1); ctx.lineTo(nx, ny - 1); ctx.stroke();
            ctx.strokeStyle = G.css(hide, 0.99);
          }
          x = nx; y = ny; segL *= 0.94;
        }
        // water column while drinking
        if (this.state === 'drink' && env.waterhole.level > 0.1) {
          ctx.strokeStyle = 'rgba(180,225,240,0.5)';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + Math.sin(env.time * 9) * 1.5, y + 4);
          ctx.stroke();
        }
      }

      /* --- near legs ---------------------------------------------- */
      drawLeg(fh, ph, 1, legCol);
      drawLeg(hh, ph + Math.PI * 0.5, -1, legCol);

      /* --- trumpet rings ------------------------------------------ */
      if (this.state === 'trumpet') {
        const t = (this.stateT % 1.3) / 1.3;
        const tip = this.trunkTip();
        const lx = (tip.x - this.x) / s, ly = (tip.y - this.y) / s;
        ctx.strokeStyle = 'rgba(255,236,196,' + (0.42 * (1 - t)).toFixed(3) + ')';
        ctx.lineWidth = 1.4;
        for (let i = 0; i < 3; i++) {
          ctx.beginPath();
          ctx.arc(lx, ly, 6 + t * 26 + i * 6, -1.1, 0.5);
          ctx.stroke();
        }
      }
      ctx.restore();
      this.drawMoodBadge(ctx, env);
    }
  }

  /* ================================================================== *
   * LEOPARD — Panthera pardus
   * ------------------------------------------------------------------ *
   * BEHAVIOUR NOTES
   *  - Strictly solitary: leopards actively keep distance from each other
   *    (separation steering) and from the other species.
   *  - Movement is stealth + burst: long low stalks through grass (the
   *    body drops and partially hides) punctuated by fast sprints.
   *  - They cache food and rest in trees. Here: a climb state that runs
   *    up an acacia trunk, perches on a branch scanning the plain, then
   *    descends. Climbing is far more likely in the hot dry season
   *    (shade + vantage) and rare during storms/tornado.
   * ================================================================== */
  class Leopard extends Animal {
    constructor(opts) {
      super(opts);
      this.species = 'leopard';
      this.sizeMul = 0.82;
      this.cruise = 46;
      this.fleeMul = 2.2;
      this.bodyLen = 44;
      this.baseHit = 24;
      this.baseBodyH = 28;
      this.stealth = 0;           // 0 upright .. 1 crouched
      this.climbT = 0;
      this.tree = null;
      this.climbY = 0;            // 0 ground .. 1 perch
      this.cooldown = rand(4, 12);
      this.tailPh = rand(TAU);
      // rosette pattern, generated once per individual
      this.rosettes = [];
      for (let i = 0; i < 26; i++) {
        this.rosettes.push({
          u: this.rng.range(-1, 0.95), v: this.rng.range(-1, 0.9),
          r: this.rng.range(1.3, 2.6), rot: this.rng.range(0, TAU),
          g: this.rng.range(0.6, 1.5),
        });
      }
      this.legSpots = [];
      for (let i = 0; i < 8; i++) this.legSpots.push({ u: this.rng.range(-1, 1), v: this.rng.range(0, 1), r: this.rng.range(0.6, 1.1) });
    }

    think(world, m) {
      const env = world.env;
      this.cooldown -= 1;
      // Dry season + calm weather => tree time. Storms keep them low.
      const climbChance = clamp(lerp(0.42, 0.14, m.seasonT) * (1 - m.sev * 1.1), 0, 0.5);
      if (this.cooldown <= 0 && Math.random() < climbChance) {
        const tree = this.findTree(env);
        if (tree) { this.tree = tree; this.setState('climb', 30); this.cooldown = rand(3, 8); return; }
      }
      const r = Math.random();
      if (r < 0.3 + (1 - m.seasonT) * 0.12) this.setState('stalk', rand(3, 7));
      else if (r < 0.52) this.setState('sprint', rand(1.2, 2.6));
      else if (r < 0.62) this.setState('alert', rand(1.5, 3));
      else this.setState('walk', rand(3, 6));
    }

    /** Nearest tree ahead whose depth band matches this leopard's lane. */
    findTree(env) {
      let best = null, bestD = 1e9;
      for (const t of env.trees) {
        if (Math.abs(t.depth - this.depth) > 0.22) continue;
        const d = wrapDelta(this.x, t.x, env.W);
        if (d < 10) continue;                     // must be ahead of us
        if (d < bestD) { bestD = d; best = t; }
      }
      return best;
    }

    onEnterState(st) {
      if (st === 'stalk') this.setMood('patrol', 2);
      else if (st === 'climb') { this.climbY = 0; this.climbT = 0; this.setMood('climb', 3); }
      else if (st === 'sprint') this.setMood('flee', 1.4);
      else if (st === 'alert') this.setMood('alert', 2);
    }

    update(dt, world) {
      const env = world.env, m = this.envMods(world);
      this.speedMul = m.speed;
      const inTree = this.state === 'climb' || this.state === 'perch' || this.state === 'descend';
      if (!inTree) { if (!this.avoidTornado(dt, world) && this.needsThink()) this.think(world, m); }
      else this.climbT += dt;

      let speed = this.cruise * m.speed;
      let stealthTarget = 0;

      switch (this.state) {
        case 'stalk':
          speed = this.cruise * 0.34 * m.speed;
          stealthTarget = 1;
          break;
        case 'sprint':
          speed = this.cruise * 1.9 * m.speed;
          if (this.stateT > this.stateDur) this.setState('walk', rand(2, 4));
          break;
        case 'alert':
          speed = this.cruise * 0.18;
          stealthTarget = 0.45;
          if (this.stateT > this.stateDur) this.setState('walk');
          break;
        case 'flee':
          speed = this.cruise * this.fleeMul * m.speed;
          if (this.stateT > this.stateDur) this.setState('walk');
          break;

        /* ---- vertical tree sequence ---- */
        case 'climb': {
          const tree = this.tree;
          if (!tree) { this.setState('walk'); break; }
          const perch = tree.perch(env);
          const d = wrapDelta(this.x, perch.trunkX, env.W);
          if (this.climbY < 0.01 && Math.abs(d) > 4 * env.sceneScale) {
            // walk to the trunk first
            speed = this.cruise * clamp(Math.abs(d) / 50, 0.35, 1.2);
            this.depthTarget = tree.depth;
          } else {
            speed = 0.5;                         // hug the trunk
            this.climbY = Math.min(1, this.climbY + dt * 0.55);
            this.x = approach(this.x, perch.trunkX, 6, dt);
            if (this.climbY >= 1) this.setState('perch', rand(4, 10));
          }
          break;
        }
        case 'perch': {
          speed = 0.2;
          const tree = this.tree;
          if (tree) this.x = approach(this.x, tree.perch(env).x, 3, dt);
          this.headTurn = Math.sin(this.stateT * 0.7) * 1.4;
          if (chance(dt * 0.3)) this.setMood('patrol', 2.2);
          if (this.stateT > this.stateDur || (world.weather.tornado.strength > 0.5 && chance(dt))) this.setState('descend', 6);
          break;
        }
        case 'descend': {
          speed = 0.5;
          this.climbY = Math.max(0, this.climbY - dt * 0.7);
          if (this.climbY <= 0) { this.tree = null; this.setState('walk', rand(3, 6)); }
          break;
        }
        default:
          speed = this.cruise * m.speed;
      }

      /* ---- solitary separation: push away from every other animal ---- */
      if (!inTree) {
        let push = 0;
        for (const o of world.animals.list) {
          if (o === this) continue;
          const d = wrapDelta(this.x, o.x, env.W);
          const ad = Math.abs(d);
          const near = (o.species === 'leopard' ? 190 : 110) * env.sceneScale;
          if (ad < near && Math.abs(o.depth - this.depth) < 0.3) {
            push += (1 - ad / near) * (d > 0 ? -1 : 1);
          }
        }
        if (Math.abs(push) > 0.25) {
          speed *= clamp(1 + push * 0.5, 0.45, 1.7);
          if (chance(dt * 2)) this.depthTarget = clamp(this.depth + (push > 0 ? -1 : 1) * 0.2, 0.08, 1);
        }
        if (this.state === 'walk' && chance(dt * 0.12)) this.depthTarget = clamp(this.depth + rand(-0.25, 0.25), 0.08, 1);
      }

      this.stealth = approach(this.stealth, stealthTarget, 3, dt);
      this.stepCommon(dt, world, speed);
      // climbing overrides the vertical position
      if (inTree && this.tree) {
        const perch = this.tree.perch(env);
        this.y = lerp(env.laneY(this.tree.depth), perch.y, smoothstep(this.climbY));
      }
      this.bob = Math.sin(this.legPhase * 2) * 0.7 * (1 - this.stealth * 0.5);
    }

    draw(ctx, world) {
      const env = world.env, G = env.grade;
      const s = this.s;
      const coat = '#e0b559', coatLit = '#f3d899', belly = '#f8ecd2';
      const spotCol = '#3a2a17';
      const climbing = this.climbY > 0.02;
      const vertical = smoothstep(clamp(this.climbY * 1.25, 0, 1)) * (this.state === 'perch' ? 0 : 1);

      // Stalking in tall grass partially conceals the leopard.
      const concealed = this.stealth * 0.3 * (1 - this.climbY);

      ctx.save();
      ctx.translate(this.x, this.y);
      ctx.scale(s, s);
      if (!climbing) this.drawShadow(ctx, env, this.bodyLen, 20);
      ctx.globalAlpha = 1 - concealed;

      // rotate to a vertical hugging pose while climbing the trunk
      if (vertical > 0.01) ctx.rotate(-vertical * 1.32);

      const crouch = this.stealth * 7;
      const bodyY = -20 + crouch + this.bob + Math.sin(this.breathPh) * 0.4;
      const sprint = saturate((Math.abs(this.vx) / s) / (this.cruise * 1.6));
      const bound = this.state === 'sprint' ? Math.sin(this.legPhase * 2) * 2.2 : 0;
      const stride = lerp(6.5, 13, sprint) * (1 - this.stealth * 0.35) * (climbing ? 0.4 : 1);
      const lift = lerp(2.6, 8, sprint) * (climbing ? 1.4 : 1);
      const ph = this.legPhase;

      const fh = { x: 13, y: bodyY + 2 - bound * 0.3 }, hh = { x: -14, y: bodyY + 2 + bound * 0.3 };
      const gripping = climbing && this.state !== 'perch';
      const drawLeg = (hip, phase, bend, col, dark) => {
        let tx, ty;
        if (this.state === 'perch') {
          // draped over the branch, paws dangling
          tx = hip.x + 1.5;
          ty = 6.5 + Math.sin(this.breathPh * 0.8 + phase) * 0.7;
        } else if (gripping) {
          // reaching limbs that grip the trunk
          const reach = Math.sin(phase + this.climbT * 4) * 3.5;
          tx = hip.x + reach * 0.6; ty = 1 + Math.cos(phase) * 2.5;
        } else {
          footCycle(phase, stride, lift, _ft);
          tx = hip.x + _ft.x; ty = _ft.y;
        }
        ik2(ctx, hip.x, hip.y, tx, ty, 9.5, 10, bend, 2.9, col, 1.7, dark);
        return { tx, ty };
      };
      drawLeg(fh, ph + Math.PI, 1, G.css(mixStr(coat, spotCol, 0.3), 0.76), G.css(spotCol, 0.9));
      drawLeg(hh, ph + Math.PI * 1.5, -1, G.css(mixStr(coat, spotCol, 0.3), 0.76), G.css(spotCol, 0.9));

      /* --- long tail: hangs and curls when treed ------------------- */
      {
        const segs = 7, segL = 6.2;
        let tx = -19, ty = bodyY + 1;
        // hangs straight down when treed; otherwise sweeps back and hooks up
        let a = climbing ? Math.PI * 0.52 : Math.PI * (0.97 - sprint * 0.12) + this.stealth * 0.05;
        ctx.strokeStyle = G.css(coat, 0.94);
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(tx, ty);
        const pts = [];
        for (let i = 0; i < segs; i++) {
          a += Math.sin(this.tailPh * 2.1 - i * 0.6) * (0.1 + this.fear * 0.22) +
            (climbing ? 0.02 : (i > 3 ? 0.15 : 0.03));
          tx += Math.cos(a) * segL;
          ty += Math.sin(a) * segL;
          if (!climbing && ty > 0.5) ty = 0.5;         // never drag underground
          pts.push(tx, ty);
          ctx.lineTo(tx, ty);
        }
        ctx.lineWidth = 2.1; ctx.stroke();
        // dark tip + ring markings
        ctx.fillStyle = G.css(spotCol, 0.95);
        fillCircle(ctx, tx, ty, 1.5);
        ctx.fillStyle = G.rgba(spotCol, 0.75);
        for (let i = 0; i < pts.length; i += 4) fillCircle(ctx, pts[i], pts[i + 1], 0.85);
      }

      /* --- body (sleek, flexible spine) ---------------------------- */
      const flex = bound * 0.5;
      const bg = ctx.createLinearGradient(0, bodyY - 9, 0, bodyY + 9);
      bg.addColorStop(0, G.css(coatLit, 1.02));
      bg.addColorStop(0.55, G.css(coat));
      bg.addColorStop(1, G.css(belly));
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.moveTo(17, bodyY);
      ctx.quadraticCurveTo(15, bodyY - 7.5, 7, bodyY - 8 - flex);
      ctx.quadraticCurveTo(-4, bodyY - 8.5 - flex * 1.4, -13, bodyY - 7);
      ctx.quadraticCurveTo(-20, bodyY - 5.5, -19.5, bodyY);
      ctx.quadraticCurveTo(-19, bodyY + 5, -13, bodyY + 5.5);
      ctx.quadraticCurveTo(-2, bodyY + 7 + flex, 8, bodyY + 5);
      ctx.quadraticCurveTo(16, bodyY + 4, 17, bodyY);
      ctx.closePath();
      ctx.fill();

      /* --- rosettes (broken rings + dark core) --------------------- */
      ctx.save();
      ctx.beginPath();   // clip so the pattern follows the silhouette
      ctx.moveTo(17, bodyY);
      ctx.quadraticCurveTo(15, bodyY - 7.5, 7, bodyY - 8 - flex);
      ctx.quadraticCurveTo(-4, bodyY - 8.5 - flex * 1.4, -13, bodyY - 7);
      ctx.quadraticCurveTo(-20, bodyY - 5.5, -19.5, bodyY);
      ctx.quadraticCurveTo(-19, bodyY + 5, -13, bodyY + 5.5);
      ctx.quadraticCurveTo(-2, bodyY + 7 + flex, 8, bodyY + 5);
      ctx.quadraticCurveTo(16, bodyY + 4, 17, bodyY);
      ctx.closePath();
      ctx.clip();
      ctx.strokeStyle = G.rgba(spotCol, 0.78);
      for (const r of this.rosettes) {
        const x = r.u * 18, y = bodyY + r.v * 7;
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.arc(x, y, r.r, r.rot, r.rot + r.g * 2.1);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, r.r, r.rot + r.g * 2.1 + 0.5, r.rot + TAU - 0.2);
        ctx.stroke();
        ctx.fillStyle = G.rgba(spotCol, 0.4);
        fillCircle(ctx, x, y, r.r * 0.42);
      }
      ctx.restore();

      /* --- head ---------------------------------------------------- */
      const headX = 21 + this.stealth * 2.5 + this.headTurn * 0.6;
      const headY = bodyY - 7 + this.stealth * 5.5;
      // neck
      ctx.fillStyle = G.css(coat, 1.01);
      ctx.beginPath();
      ctx.moveTo(9, bodyY - 7);
      ctx.quadraticCurveTo(16, bodyY - 7, headX - 1, headY + 2.5);
      ctx.lineTo(headX, headY + 5.5);
      ctx.quadraticCurveTo(14, bodyY + 1, 8, bodyY + 1);
      ctx.closePath();
      ctx.fill();
      // ears
      ctx.fillStyle = G.css(spotCol, 0.9);
      fillEllipse(ctx, headX - 3.6, headY - 4.2, 2.3, 1.9, -0.55);
      fillEllipse(ctx, headX + 1.6, headY - 4.8, 2.1, 1.8, -0.2);
      ctx.fillStyle = G.css('#f2d9ab');
      fillEllipse(ctx, headX - 3.5, headY - 4.1, 1.1, 0.85, -0.55);
      // skull
      const hg = ctx.createLinearGradient(headX - 5, headY - 5, headX + 5, headY + 5);
      hg.addColorStop(0, G.css(coatLit, 1.03));
      hg.addColorStop(1, G.css(coat, 0.96));
      ctx.fillStyle = hg;
      fillEllipse(ctx, headX, headY, 5.4, 4.7);
      // muzzle + nose
      ctx.fillStyle = G.css(belly, 1.02);
      fillEllipse(ctx, headX + 3.6, headY + 2, 2.9, 2.3);
      ctx.fillStyle = G.css('#51331d');
      fillEllipse(ctx, headX + 5.6, headY + 1.1, 1.1, 0.85);
      // face spots
      ctx.fillStyle = G.rgba(spotCol, 0.65);
      fillCircle(ctx, headX - 1.6, headY - 2.4, 0.65);
      fillCircle(ctx, headX + 0.9, headY - 3.1, 0.55);
      fillCircle(ctx, headX - 3.4, headY + 0.6, 0.5);
      // eye (amber, slit pupil)
      const eo = this.blink > 0 ? 0.2 : 1;
      ctx.fillStyle = '#f0c24a';
      fillEllipse(ctx, headX + 2.2, headY - 1.1, 1.4, 1.25 * eo);
      ctx.fillStyle = '#20150a';
      fillEllipse(ctx, headX + 2.4, headY - 1.1, 0.5, 1.1 * eo);
      if (eo > 0.5) { ctx.fillStyle = 'rgba(255,255,255,0.75)'; fillCircle(ctx, headX + 2.8, headY - 1.7, 0.35); }
      // whiskers
      ctx.strokeStyle = 'rgba(255,255,255,0.4)';
      ctx.lineWidth = 0.4;
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        ctx.moveTo(headX + 4.4, headY + 1.4 + i * 0.5);
        ctx.lineTo(headX + 9 + i, headY - 0.6 + i * 1.4);
      }
      ctx.stroke();

      /* --- near legs ---------------------------------------------- */
      drawLeg(fh, ph, 1, G.css(coat, 0.95), G.css(spotCol, 0.9));
      drawLeg(hh, ph + Math.PI * 0.5, -1, G.css(coat, 0.95), G.css(spotCol, 0.9));

      ctx.globalAlpha = 1;
      ctx.restore();
      this.drawMoodBadge(ctx, env);
    }
  }

  /* ================================================================== *
   * AnimalManager — roster, herds, depth-sorted rendering
   * ================================================================== */
  class AnimalManager {
    constructor() {
      this.list = [];
      this._order = [];
      this.prides = [];
    }

    populate(env) {
      this.list.length = 0;
      const W = env.W;
      // --- lion pride (1 male + 2 lionesses + 1 cub) ----------------
      const pride = { leader: null, members: [] };
      const lionDefs = [
        { role: 'male', formDX: 0, formDD: 0 },
        { role: 'lioness', formDX: 34, formDD: 0.09 },
        { role: 'lioness', formDX: 62, formDD: -0.07 },
        { role: 'cub', formDX: 46, formDD: 0.14 },
      ];
      lionDefs.forEach((d, i) => {
        const l = new Lion({
          x: W * 0.12 - i * 30, depth: 0.42 + d.formDD, seed: 500 + i * 13,
          role: d.role, formDX: d.formDX, formDD: d.formDD,
        });
        l.pride = pride;
        pride.members.push(l);
        if (d.role === 'male') pride.leader = l;
        this.list.push(l);
      });
      this.prides.push(pride);

      // --- elephant herd (matriarch + adult + calf) -----------------
      const herd = { leader: null, members: [] };
      const eleDefs = [
        { role: 'matriarch', formDX: 0, formDD: 0 },
        { role: 'adult', formDX: 56, formDD: -0.06 },
        { role: 'calf', formDX: 30, formDD: 0.11 },
      ];
      eleDefs.forEach((d, i) => {
        const e = new Elephant({
          x: W * 0.55 - i * 46, depth: 0.74 + d.formDD, seed: 800 + i * 29,
          role: d.role, formDX: d.formDX, formDD: d.formDD,
        });
        e.herd = herd;
        herd.members.push(e);
        if (d.role === 'matriarch') herd.leader = e;
        this.list.push(e);
      });

      // --- leopards (solitary, separate lanes) ----------------------
      this.list.push(new Leopard({ x: W * 0.3, depth: 0.9, seed: 1201 }));
      this.list.push(new Leopard({ x: W * 0.82, depth: 0.22, seed: 1307 }));

      this._order = this.list.slice();
      return this;
    }

    get counts() {
      let lion = 0, ele = 0, leo = 0;
      for (const a of this.list) {
        if (a.species === 'lion') lion++;
        else if (a.species === 'elephant') ele++;
        else leo++;
      }
      return { lion, ele, leo, total: this.list.length };
    }

    /** Keep animals inside the (possibly resized) depth band. */
    onResize(env) {
      for (const a of this.list) {
        a.depth = clamp(a.depth, 0.05, 1);
        a.depthTarget = clamp(a.depthTarget, 0.05, 1);
        a.x = clamp(a.x, -40, env.W + 40);
        if (a.tree && env.trees.indexOf(a.tree) < 0) { a.tree = null; if (a.state === 'perch' || a.state === 'climb') a.setState('walk'); }
      }
    }

    update(dt, world) {
      const list = this.list;
      for (let i = 0; i < list.length; i++) list[i].update(dt, world);
      // depth sort for painter's-algorithm rendering (tiny array)
      this._order.sort((a, b) => a.depth - b.depth);
    }

    startleAll(x, power, world) {
      for (const a of this.list) a.startle(x, power, world);
    }

    /** Draws trees and animals interleaved so occlusion is correct. */
    drawScene(ctx, world) {
      const env = world.env;
      const items = world._drawList || (world._drawList = []);
      items.length = 0;
      for (const t of env.trees) items.push({ d: t.depth, t, a: null });
      for (const a of this._order) {
        // a climbing leopard must paint after its tree
        const d = (a.tree && (a.state === 'climb' || a.state === 'perch' || a.state === 'descend'))
          ? a.tree.depth + 0.0005 : a.depth;
        items.push({ d, t: null, a, tor: null });
      }
      // the funnel occludes whatever is behind its lane and vice versa
      const tor = world.weather.tornado;
      if (tor.strength > 0.02) items.push({ d: tor.depth, t: null, a: null, tor });
      items.sort((p, q) => p.d - q.d);
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.t) it.t.draw(ctx, env);
        else if (it.tor) it.tor.draw(ctx, env);
        else it.a.draw(ctx, world);
      }
    }

    /** One-line summary of what the herd is doing (HUD). */
    describe() {
      const by = {};
      for (const a of this.list) {
        const k = a.species;
        (by[k] || (by[k] = {}))[a.state] = ((by[k] || {})[a.state] || 0) + 1;
      }
      const part = (sp, label) => {
        const m = by[sp]; if (!m) return '';
        let best = '', n = -1;
        for (const k in m) if (m[k] > n) { n = m[k]; best = k; }
        return label + ' ' + best;
      };
      return [part('lion', '🦁'), part('elephant', '🐘'), part('leopard', '🐆')].filter(Boolean).join('  ');
    }
  }

  Object.assign(S, { Animal, Lion, Elephant, Leopard, AnimalManager, drawMood, ik2 });
})(window);
