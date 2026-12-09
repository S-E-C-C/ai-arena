/**
 * animal.js — everything the three species share:
 *
 *   Ecology   season + weather → behaviour modifiers (speed, spacing, habits)
 *   Animal    base class: state machine, movement, looping, tornado fear,
 *             bounding box, colour grading, mood bubble
 *   Group     leader / follower formation with a shared tornado alarm
 *   BigCat    procedural quadruped rig (gait cycle + two-bone IK) used by
 *             Lion and Leopard
 */
(function (S) {
  'use strict';
  const {
    TAU, clamp, clamp01, lerp, damp, approach, smoothstep, wrapDelta, rand,
    limb, oval, solveIK, roundRectPath, gradeRGB, css, hex, easeOutBack, frac,
  } = S.utils;
  const Tornado = S.Tornado;

  // ====================================================================== Ecology
  /**
   * Translates the environment into habits.  Every value is a continuous
   * function of the eased season wetness and the smoothed weather, so
   * behaviour cross-fades exactly like the colours do.
   *
   *              dry season                     wet season
   *   lions      tight pride, slow, long naps   loose pride, brisk, short naps
   *   elephants  tight herd, thirsty, dust-bath roaming herd, playful trunks
   *   leopards   long siestas in trees          restless, frequent sprints
   */
  class Ecology {
    constructor() {
      this.wet = 0; this.rain = 0; this.heavy = 0; this.snow = 0; this.storm = 0; this.twister = 0; this.fair = 1;
      this.lion = { speed: 1, spread: 1, restEvery: 16, restFor: 8, canRest: true, headLow: 0 };
      this.elephant = { speed: 1, spread: 1, thirstRate: 1, trunkEvery: 12, joy: 0, earPin: 0, dust: 0 };
      this.leopard = { speed: 1, climbChance: 0.6, perchFor: 7, dashEvery: 6, crouch: 0.3 };
    }

    update(dt, world) {
      const fx = world.weather.fx, def = world.weather.def;
      const wet = this.wet = world.season.wetness;
      const rain = this.rain = clamp01(fx.rain / 0.34);            // 1 = ordinary rain
      const heavy = this.heavy = smoothstep(0.45, 0.95, fx.rain);  // 1 = downpour
      const snow = this.snow = clamp01(fx.snow);
      const storm = this.storm = damp(this.storm, def.lightning ? 1 : 0, 1.2, dt);
      const twister = this.twister = damp(this.twister, def.tornado ? 1 : 0, 1.2, dt);
      const fair = this.fair = fx.sun * (1 - rain) * (1 - snow);

      const L = this.lion;
      L.speed = lerp(0.86, 1.2, wet) * (1 - 0.16 * rain - 0.2 * heavy) * (1 - 0.34 * snow) * (1 + 0.22 * storm + 0.15 * twister);
      L.spread = lerp(0.62, 1.32, wet) * lerp(1, 0.8, rain) * lerp(1, 0.78, heavy) * lerp(1, 0.62, snow) * lerp(1, 0.78, storm);
      L.restEvery = lerp(13, 34, wet);          // seconds between naps: lions conserve energy in the dry heat
      L.restFor = lerp(9, 5, wet);
      L.canRest = rain < 0.15 && snow < 0.2 && storm < 0.3 && twister < 0.3;   // nobody naps in bad weather
      L.headLow = Math.max(rain * 0.6, heavy, snow * 0.7);

      const E = this.elephant;
      E.speed = lerp(0.9, 1.14, wet) * (1 - 0.24 * heavy) * (1 - 0.3 * snow) * (1 + 0.12 * storm + 0.2 * twister);
      E.spread = lerp(0.66, 1.25, wet) * lerp(1, 0.7, heavy) * lerp(1, 0.62, snow) * lerp(1, 0.72, storm);
      E.thirstRate = lerp(1.7, 0.7, wet);       // the dry season makes the herd seek water far more often
      E.trunkEvery = lerp(15, 8, wet) * lerp(1, 0.5, rain * (1 - heavy)) * (1 + 2 * heavy + 2 * snow);
      E.joy = clamp01(rain * (1 - heavy) + wet * fair * 0.35);   // elephants love a shower
      E.earPin = Math.max(heavy, snow);
      E.dust = (1 - wet) * fair;                // chance that a trunk action is a dust bath

      const P = this.leopard;
      P.speed = lerp(0.92, 1.18, wet) * (1 + 0.12 * rain) * (1 - 0.25 * snow) * (1 + 0.2 * storm + 0.2 * twister);
      let climb = lerp(0.72, 0.36, wet);        // shade in the dry heat …
      climb = lerp(climb, 0.94, rain);          // … shelter from rain
      climb = lerp(climb, 0.2, snow);
      P.climbChance = climb * (1 - storm) * (1 - twister);   // trees are no place to be in lightning or a tornado
      P.perchFor = lerp(9, 5, wet) + rain * 4;
      P.dashEvery = lerp(8, 4.5, wet);
      P.crouch = lerp(0.36, 0.2, wet) + heavy * 0.2;
    }
  }

  // ====================================================================== moods
  // persistent moods keep their bubble; the others show it briefly after a change
  const MOOD_STICKY = { sleepy: 1, scared: 1, drinking: 1, relaxed: 1 };
  const MOOD_COLORS = {
    alert: '#f39a1f', scared: '#e5352b', happy: '#ea4f7c', thirsty: '#3a9be0', drinking: '#3a9be0',
    cold: '#62b5e8', grumpy: '#6d7a88', relaxed: '#4f9d45', playful: '#f2b21a', sleepy: '#ffffff',
  };

  /** Draws the icon of a mood centred on (0, 0), about 8 units tall. */
  function moodGlyph(ctx, mood, t) {
    const c = MOOD_COLORS[mood] || '#444444';
    ctx.fillStyle = c; ctx.strokeStyle = c;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    switch (mood) {
      case 'alert':
        ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(0, -3.6); ctx.lineTo(0, 0.9); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, 3.6, 1.15, 0, TAU); ctx.fill();
        break;
      case 'scared':
        ctx.lineWidth = 1.8; ctx.beginPath();
        ctx.moveTo(-2, -3.6); ctx.lineTo(-2, 0.9); ctx.moveTo(2, -3.6); ctx.lineTo(2, 0.9); ctx.stroke();
        ctx.beginPath(); ctx.arc(-2, 3.6, 1.05, 0, TAU); ctx.arc(2, 3.6, 1.05, 0, TAU); ctx.fill();
        break;
      case 'happy': // heart
        ctx.beginPath();
        ctx.moveTo(0, 3.6);
        ctx.bezierCurveTo(-5.4, -0.4, -3.4, -4.6, 0, -1.9);
        ctx.bezierCurveTo(3.4, -4.6, 5.4, -0.4, 0, 3.6);
        ctx.fill();
        break;
      case 'thirsty':
      case 'drinking': // water drop
        ctx.beginPath();
        ctx.moveTo(0, -4.2);
        ctx.bezierCurveTo(3.8, 0.2, 3.3, 3.9, 0, 3.9);
        ctx.bezierCurveTo(-3.3, 3.9, -3.8, 0.2, 0, -4.2);
        if (mood === 'drinking') ctx.fill(); else { ctx.lineWidth = 1.3; ctx.stroke(); }
        break;
      case 'cold': // snowflake
        ctx.lineWidth = 1.3; ctx.beginPath();
        for (let i = 0; i < 3; i++) {
          const a = (i / 3) * Math.PI;
          ctx.moveTo(Math.cos(a) * 4, Math.sin(a) * 4); ctx.lineTo(-Math.cos(a) * 4, -Math.sin(a) * 4);
        }
        ctx.stroke();
        break;
      case 'grumpy': // rain cloud
        ctx.beginPath();
        ctx.arc(-1.9, -1, 2.3, 0, TAU); ctx.arc(1.3, -1.7, 2.7, 0, TAU); ctx.arc(3, -0.2, 1.7, 0, TAU);
        ctx.fill();
        ctx.fillRect(-3.6, -1.2, 7.4, 2.4);
        ctx.lineWidth = 1; ctx.beginPath();
        ctx.moveTo(-2, 2.4); ctx.lineTo(-2.7, 4.2); ctx.moveTo(0.6, 2.4); ctx.lineTo(-0.1, 4.2); ctx.moveTo(3, 2.4); ctx.lineTo(2.3, 4.2);
        ctx.stroke();
        break;
      case 'relaxed': // leaf
        ctx.beginPath();
        ctx.moveTo(-3.8, 2.8);
        ctx.bezierCurveTo(-3.6, -3, 1.2, -4.4, 4, -3.6);
        ctx.bezierCurveTo(4.6, 0.4, 1.2, 4, -3.8, 2.8);
        ctx.fill();
        break;
      case 'playful': // four-point sparkle
        ctx.beginPath();
        ctx.moveTo(0, -4.4); ctx.quadraticCurveTo(0.7, -0.7, 4.4, 0); ctx.quadraticCurveTo(0.7, 0.7, 0, 4.4);
        ctx.quadraticCurveTo(-0.7, 0.7, -4.4, 0); ctx.quadraticCurveTo(-0.7, -0.7, 0, -4.4);
        ctx.fill();
        break;
      default:
        break;
    }
  }

  // ====================================================================== Animal
  let NEXT_ID = 1;
  const TMP = [0, 0, 0];

  class Animal {
    constructor(world, opts) {
      const o = opts || {};
      this.world = world;
      this.id = NEXT_ID++;
      this.name = o.name || 'Animal';
      this.role = o.role || '';
      this.species = 'animal';
      this.kindLabel = 'Animal';
      // position: x = world x, t = depth on the ground band (0 horizon … 1 near); y is derived from t
      this.x = 0;
      this.t = o.laneT !== undefined ? o.laneT : 0.5;
      this.homeT = this.t;
      this.y = 0;
      this.vx = 0;
      this.speed = 0;            // signed along `facing`
      this.facing = 1;           // +1 → walking right, −1 → fleeing left
      this.flip = 1;             // animated facing (passes through 0 while turning)
      this.sizeMul = 1;
      this.scale = 1;
      this.walkSpeed = 30;
      this.maxSpeed = 60;        // used by the lightning safe-zone look-ahead
      this.gait = Math.random(); // gait cycle phase (cycles)
      this.moveBlend = 0;        // 0 standing … 1 walking (blends the leg animation in)
      this.clock = rand(100);    // private animation clock so individuals are out of phase
      this.loops = 0;            // how many times it has wrapped right → left
      this.group = null;
      this.slot = 0;
      this.attached = false;     // true while tied to scenery (leopard in a tree)
      this.targetable = true;    // can the tornado hunt it?
      this.fear = 0;
      this.fleeDir = 1;
      this.startle = 0;          // seconds of thunder-startle left
      this.bounds = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
      this.sortY = 0;
      this.halfLen = 40; this.height = 50; this.reachFront = 10; this.reachBack = 10;
      // mood
      this.mood = 'calm';
      this.moodAge = 0;
      this.moodShown = 0;
      this.moodX = 30; this.moodY = 70;
      this.blink = rand(1.5, 5);
      this.eyeClosed = 0;
      this.breathTimer = rand(0.5, 2.5);
      // graded colours (rebuilt when the palette changes)
      this.baseColors = null;
      this.col = {};
      this._colVersion = -1;
    }

    get title() { return this.name + ' · ' + this.kindLabel; }
    describe() { return this.fsm.name + ' · mood: ' + this.mood; }

    setMood(mood) {
      if (mood === this.mood) return;
      this.mood = mood;
      this.moodAge = 0;
    }

    /** Thunder reaction hook (species override it). */
    onThunder() { this.startle = 2.4; }

    // ------------------------------------------------------------------ tornado awareness
    /**
     * Shared flee trigger.  An animal panics when the funnel (already while it
     * is descending) comes within ALARM_RADIUS and only calms down beyond
     * SAFE_RADIUS (hysteresis).  Members of a group share the alarm so herds
     * stampede together.
     */
    senseTornado(dt, world) {
      const T = world.weather.tornado;
      if (!T.threatening) {
        this.fear = Math.max(0, this.fear - dt * 1.2);
      } else {
        const d = T.distanceTo(this);
        if (d < Tornado.ALARM_RADIUS) {
          if (this.fear <= 0) {
            // run away from it; when it is roughly alongside keep going forward
            this.fleeDir = this.x - T.x > -30 ? 1 : -1;
            if (this.group) this.group.raiseAlarm(this.fleeDir);
          } else if (d < Tornado.ALARM_RADIUS * 0.55) {
            this.fleeDir = this.x >= T.x ? 1 : -1;   // it is gaining from the other side: reverse
          }
          this.fear = 1;
        } else if (d > Tornado.SAFE_RADIUS) {
          this.fear = Math.max(0, this.fear - dt * 1.1);
        }
      }
      if (this.group && this.group.alarmed) {
        if (this.fear <= 0) this.fleeDir = this.group.fleeDir;
        this.fear = Math.max(this.fear, 0.5);
      }
      return this.fear > 0;
    }

    /**
     * Never walk into a tornado: while a funnel is ahead within a cautious
     * distance the animal holds back to the funnel's own pace, so it trails
     * the storm instead of repeatedly blundering into the alarm radius.
     */
    cautionSpeed(world, speed) {
      const T = world.weather.tornado;
      if (!T.threatening || T.x <= this.x) return speed;
      if (T.distanceTo(this) > Tornado.SAFE_RADIUS + 70) return speed;
      const pace = T.vx > 0 ? T.vx * 0.8 : 0;
      return speed < pace ? speed : pace;
    }

    // ------------------------------------------------------------------ movement helpers
    /** Accelerate towards a target speed along the facing direction and advance. */
    advance(dt, targetSpeed, accel) {
      this.speed = approach(this.speed, targetSpeed, accel * dt);
      this.vx = this.speed * this.facing;
      this.x += this.vx * dt;
    }

    /** Drift towards a depth lane. */
    seekDepth(dt, t, rate) {
      this.t = approach(this.t, clamp(t, 0.24, 0.98), rate * dt);
    }

    /** Speed that keeps a follower in its formation slot (catch up / hang back). */
    followSpeed(world, base) {
      const g = this.group;
      const ex = wrapDelta(g.slotX(this.slot) - this.x, world.loopLength);
      const lead = Math.max(0, g.leader.speed * g.leader.facing);
      return clamp(lead + ex * 0.55, base * 0.42, base * 1.9);
    }

    // ------------------------------------------------------------------ per-frame
    update(dt, world) {
      const v = world.view;
      this.clock += dt;
      this.moodAge += dt;
      // a lasting mood re-announces itself every now and then
      if (this.mood !== 'calm' && this.moodAge > 9 + (this.id % 4)) this.moodAge = 0;
      if (this.startle > 0) this.startle -= dt;
      this.fsm.update(dt);

      // seamless loop: leave on the right → re-enter from the left
      const sx = this.x - world.cam.x, m = world.loopMargin;
      if (sx > v.w + m) { this.x -= v.w + 2 * m; this.loops++; }
      else if (sx < -m - 34) { this.x = world.cam.x - m - 34; }

      this.flip = approach(this.flip, this.facing, dt * 7);
      this.t = clamp(this.t, 0.2, 0.99);
      this.y = v.groundY(this.t);
      this.scale = this.sizeMul * v.depthScale(this.t);

      // blink
      this.blink -= dt;
      if (this.blink <= 0) { this.eyeClosed = 0.13; this.blink = rand(2, 6); }
      if (this.eyeClosed > 0) this.eyeClosed -= dt;

      // mood bubble visibility
      const show = this.mood !== 'calm' && (MOOD_STICKY[this.mood] || this.moodAge < 3.4) ? 1 : 0;
      this.moodShown = approach(this.moodShown, show, dt * (show ? 4 : 2.5));

      this.animate(dt, world);
      this.updateBounds(world);
    }

    animate() {}

    /** World-space bounding box of the current pose (lightning safe zone + picking). */
    updateBounds() {
      const s = this.scale, b = this.bounds;
      const f = this.facing;
      const front = (this.halfLen + this.reachFront) * s, back = (this.halfLen + this.reachBack) * s;
      b.minX = this.x - (f > 0 ? back : front);
      b.maxX = this.x + (f > 0 ? front : back);
      b.minY = this.y - this.height * s;
      b.maxY = this.y + 3;
      this.sortY = this.y;
    }

    /** Cold-weather breath puff from the muzzle (local coordinates mx, my). */
    breathe(dt, world, mx, my) {
      if (world.eco.snow < 0.4) return;
      this.breathTimer -= dt;
      if (this.breathTimer > 0) return;
      this.breathTimer = rand(1.6, 2.8);
      const sx = this.x - world.cam.x;
      if (sx < -20 || sx > world.view.w + 20) return;
      world.particles.emitBreath(this.x + mx * this.scale * this.facing, this.y + my * this.scale, this.facing, this.scale);
    }

    /** Footfall effects: splashes in puddles, dust when running on dry ground. */
    footfall(world, lx, running) {
      const sx = this.x - world.cam.x;
      if (sx < -10 || sx > world.view.w + 10) return;
      const wx = this.x + lx * this.scale * this.facing, wy = this.y;
      const fx = world.weather.fx;
      if (world.weather.puddles.levelAt(wx, wy) > 0.25) {
        world.particles.emitSpray(wx, wy - 1, running ? 6 : 3, this.vx * 0.3, running ? -95 : -60, 34, wy + 1);
      } else if (running && fx.groundWet < 0.35 && fx.snowCover < 0.3) {
        world.particles.emitDust(wx, wy - 1, 1, 3, 0, 0.9 * this.scale);
      } else if (running && fx.snowCover >= 0.3) {
        world.particles.emitDust(wx, wy - 1, 1, 3, 2, 0.8 * this.scale);
      }
    }

    // ------------------------------------------------------------------ rendering
    /** Re-grade the coat colours when the weather / season palette changed. */
    syncColors(world) {
      const pal = world.palette;
      if (this._colVersion === pal.version) return;
      const fx = world.weather.fx, base = this.baseColors;
      const wetFur = 1 - 0.1 * fx.groundWet;
      for (const k in base) {
        gradeRGB(TMP, base[k], fx);
        TMP[0] *= wetFur; TMP[1] *= wetFur; TMP[2] *= wetFur;
        this.col[k] = css(TMP);
      }
      this._colVersion = pal.version;
    }

    onScreen(world, pad) {
      const sx = this.x - world.cam.x;
      return sx > -pad && sx < world.view.w + pad;
    }

    drawShadow(ctx, world) {
      if (this.attached || !this.onScreen(world, 140)) return;
      const s = this.scale, sx = this.x - world.cam.x;
      ctx.fillStyle = world.shadowStyle;
      ctx.beginPath();
      ctx.ellipse(sx + 2 * s * this.facing, this.y + 1, this.halfLen * s * 1.04, this.halfLen * s * 0.17, 0, 0, TAU);
      ctx.fill();
    }

    draw(ctx, world) {
      if (!this.onScreen(world, 230)) return;
      this.syncColors(world);
      const f = Math.abs(this.flip) < 0.08 ? (this.flip < 0 ? -0.08 : 0.08) : this.flip;
      ctx.save();
      ctx.translate(this.x - world.cam.x, this.y);
      ctx.scale(this.scale * f, this.scale);
      this.render(ctx, world);
      ctx.restore();
    }

    render() {}

    /** Small speech bubble (or floating Zs) above the head. */
    drawMood(ctx, world) {
      if (this.moodShown < 0.03 || !this.onScreen(world, 30)) return;
      const v = world.view;
      // bubbles are scaled up on tiny screens so they stay readable in the embed preview
      const k = clamp(0.62 / v.scale, 1, 1.75) * (0.8 + 0.25 * this.t);
      const pop = easeOutBack(this.moodShown);
      const bx = this.x - world.cam.x + this.moodX * this.scale * this.flip;
      const by = this.moodAnchorY() - 9 * k;
      if (this.mood === 'sleepy') {
        // three Zs drifting up one after another
        ctx.strokeStyle = 'rgba(255,255,255,0.95)';
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        for (let i = 0; i < 3; i++) {
          const ph = frac(this.clock * 0.45 + i / 3);
          const zs = (1.6 + ph * 2.2) * k * this.moodShown;
          const zx = bx + (ph * 9 + Math.sin(ph * 6) * 1.5) * k, zy = by + 6 * k - ph * 17 * k;
          ctx.globalAlpha = Math.sin(ph * Math.PI) * this.moodShown;
          ctx.lineWidth = 1.1 * k;
          ctx.beginPath();
          ctx.moveTo(zx - zs, zy - zs); ctx.lineTo(zx + zs, zy - zs); ctx.lineTo(zx - zs, zy + zs); ctx.lineTo(zx + zs, zy + zs);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
        return;
      }
      const shake = this.mood === 'scared' ? Math.sin(this.clock * 38) * 0.9 * k : 0;
      ctx.save();
      ctx.translate(bx + shake, by);
      ctx.scale(k * pop, k * pop);
      ctx.globalAlpha = Math.min(1, this.moodShown * 1.3) * 0.95;
      // bubble with a little tail
      ctx.fillStyle = '#fffdf6';
      ctx.beginPath();
      roundRectPath(ctx, -8, -7.5, 16, 14, 5);
      ctx.moveTo(-2.6, 6); ctx.lineTo(-0.4, 10.4); ctx.lineTo(2.4, 6); ctx.closePath();
      ctx.fill();
      moodGlyph(ctx, this.mood, this.clock);
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    moodAnchorY() { return this.y - this.moodY * this.scale; }
  }

  // ====================================================================== Group
  /**
   * A pride or herd.  The first member leads; the others steer towards
   * formation slots behind it.  `spread` (from Ecology) scales the slots, so
   * groups visibly tighten in the dry season / bad weather and loosen in the
   * wet season.  Distances are measured on the looped world, so a follower
   * keeps walking right even after its leader has wrapped to the left edge.
   */
  class Group {
    constructor(world, members, slots, baseT) {
      this.world = world;
      this.members = members;
      this.leader = members[0];
      this.slots = slots;
      this.baseT = baseT;
      this.spread = 1;
      this.alarmed = false;
      this.fleeDir = 1;
      this._calm = 0;
      for (let i = 0; i < members.length; i++) { members[i].group = this; members[i].slot = i; }
    }

    place(x) {
      for (let i = 0; i < this.members.length; i++) {
        const m = this.members[i];
        m.x = x + this.slots[i].dx * this.spread;
        m.t = m.homeT = this.slotT(i);
      }
    }

    slotX(i) { return this.leader.x + this.slots[i].dx * this.spread; }
    slotT(i) { return this.baseT + this.slots[i].dt * (0.55 + 0.45 * this.spread); }

    raiseAlarm(dir) {
      if (!this.alarmed) { this.alarmed = true; this.fleeDir = dir; }
      this._calm = 0;
    }

    update(dt, world) {
      // the shared alarm ends once the funnel is gone or every member is at a safe distance
      if (this.alarmed) {
        const T = world.weather.tornado;
        let min = Infinity;
        if (T.threatening) for (let i = 0; i < this.members.length; i++) min = Math.min(min, T.distanceTo(this.members[i]));
        if (min > Tornado.SAFE_RADIUS) {
          this._calm += dt;
          if (this._calm > 0.7) this.alarmed = false;
        } else {
          this._calm = 0;
        }
      }
    }
  }

  // ====================================================================== BigCat rig
  const IK = [0, 0, 0, 0];
  const FOOT = [0, 0];

  /** Foot offset in the gait cycle: planted and sliding back (stance), then lifted and swung forward. */
  function footCycle(out, phase, duty, stride, lift) {
    if (phase < duty) {
      out[0] = stride * (0.5 - phase / duty);
      out[1] = 0;
    } else {
      const u = (phase - duty) / (1 - duty);
      out[0] = stride * (-0.5 + u * u * (3 - 2 * u));
      out[1] = -lift * Math.sin(Math.PI * u);
    }
    return out;
  }

  /**
   * Shared cat body.  A subclass supplies `shape` (joint positions, bone
   * lengths, gait numbers), the torso path and the head / coat details.
   *
   * Legs are not key-framed: each paw follows footCycle() and the joints are
   * solved with two-bone IK, so the same rig walks, trots, gallops, crouches
   * and lies down just by changing the body height and the paw targets.
   */
  class BigCat extends Animal {
    constructor(world, opts) {
      super(world, opts);
      this.pose = { lie: 0, sleep: 0, crouch: 0, headLow: 0, run: 0, pitch: 0, bounce: 0, flinch: 0, earBack: 0, hop: 0 };
      this.goal = { lie: 0, sleep: 0, crouch: 0, headLow: 0, run: 0 };
      this._prevPhase = 0;
      this.tailSwish = rand(TAU);
    }

    animate(dt, world) {
      const P = this.pose, G = this.goal, sh = this.shape;
      P.lie = approach(P.lie, G.lie, dt / 0.75);
      P.sleep = approach(P.sleep, G.sleep * P.lie, dt / 1.1);
      P.crouch = damp(P.crouch, G.crouch, 5, dt);
      P.headLow = damp(P.headLow, G.headLow, 4, dt);
      P.run = damp(P.run, G.run, 5, dt);
      P.flinch = damp(P.flinch, this.startle > 1.9 ? 1 : 0, 9, dt);
      P.earBack = damp(P.earBack, this.startle > 0 || this.fear > 0 ? 1 : world.eco.heavy, 6, dt);

      // gait: cadence follows the real ground speed so the feet do not slide
      const local = Math.abs(this.speed) / this.scale;
      this.moveBlend = damp(this.moveBlend, clamp01(local / 10), 9, dt);
      const stride = lerp(sh.stride, sh.runStride, P.run), duty = lerp(sh.duty, sh.runDuty, P.run);
      // (a gallop turns over a little faster than pure foot-planting would give: it reads as more urgent)
      this.gait += (local * duty / stride) * (1 + 0.45 * P.run) * dt;
      if (this.gait > 1024) this.gait -= 1024;
      // gallop: the body pitches and bounces once per cycle
      const gp = this.gait * TAU;
      P.pitch = Math.sin(gp + 0.6) * 0.075 * P.run * this.moveBlend;
      P.bounce = (0.5 + 0.5 * Math.sin(gp * (P.run > 0.5 ? 1 : 2))) * lerp(0.8, 3.4, P.run) * this.moveBlend;
      // footfall of the near fore paw
      const ph = frac(this.gait + lerp(sh.phases[0], sh.runPhases[0], P.run));
      if (ph < this._prevPhase && this.moveBlend > 0.5) this.footfall(world, sh.fore.home + stride * 0.5, P.run > 0.5);
      this._prevPhase = ph;
      this.tailSwish += dt * (1.6 + 2.4 * P.run + (this.startle > 0 ? 5 : 0));
      this.breathe(dt, world, sh.head[0] + sh.headR + 4, sh.head[1] + 2);
    }

    /**
     * Adds the far or the near pair of legs to the current path.
     *
     * Each leg has three visible segments like a real cat's:
     *   fore:  upper arm → fore-arm → pastern   (elbow points backwards)
     *   hind:  thigh → shin → metatarsus        (knee points forwards, hock backwards)
     * The paw follows footCycle(); the ankle (wrist / hock) sits at a pose-
     * dependent offset from the paw and the upper two bones are solved by IK
     * from the shoulder / hip to that ankle.  Lying down only moves the paw
     * targets and lowers the body — the IK folds the legs into a sphinx pose.
     */
    _legs(ctx, near, by) {
      const sh = this.shape, P = this.pose;
      const stride = lerp(sh.stride, sh.runStride, P.run), duty = lerp(sh.duty, sh.runDuty, P.run);
      const lift = lerp(sh.lift, sh.runLift, P.run);
      const mb = this.moveBlend * (1 - P.lie);
      const ox = near ? 0 : 3.2;                           // far legs sit a touch further forward (perspective)
      const cp = Math.cos(P.pitch), sp = Math.sin(P.pitch);
      const pawY = -sh.paw[1];
      for (let k = 0; k < 2; k++) {
        const front = k === 0;
        const L = front ? sh.fore : sh.hind;
        const idx = (front ? 0 : 2) + (near ? 0 : 1);
        const phase = frac(this.gait + lerp(sh.phases[idx], sh.runPhases[idx], P.run));
        footCycle(FOOT, phase, duty, stride, lift);
        const reach = (FOOT[0] / (stride * 0.5)) * mb;     // −1 = far back … +1 = far forward
        // paw target and ankle offset (the ankle rolls over the paw during the stride)
        let px = L.home + ox + FOOT[0] * mb, py = pawY + FOOT[1] * mb;
        let ax = L.ankle[0] - L.ankle[2] * reach, ay = L.ankle[1];
        if (P.lie > 0) {
          px = lerp(px, L.lieFoot + ox + (near ? 0 : L.lieFar), P.lie);
          py = lerp(py, pawY, P.lie);
          ax = lerp(ax, L.lieAnkle[0], P.lie);
          ay = lerp(ay, L.lieAnkle[1], P.lie);
        }
        // shoulder / hip after body pitch (rotation about the body centre), body drop and a little stride slide
        const rx = L.joint[0] - sh.pivot[0], ry = L.joint[1] - sh.pivot[1];
        const jx = sh.pivot[0] + rx * cp - ry * sp + ox + FOOT[0] * mb * 0.16;
        const jy = sh.pivot[1] + rx * sp + ry * cp + by;
        solveIK(IK, jx, jy, px + ax, py + ay, L.len[0], L.len[1], L.bend);
        limb(ctx, jx, jy, L.r[0], IK[0], IK[1], L.r[1]);
        limb(ctx, IK[0], IK[1], L.r[1], IK[2], IK[3], L.r[2]);
        // pastern / metatarsus keeps its length even when the IK had to pull the ankle in
        const fx = IK[2] - ax, fy = IK[3] - ay;
        limb(ctx, IK[2], IK[3], L.r[2], fx, fy, L.r[3]);
        oval(ctx, fx + sh.paw[0] * 0.42, fy, sh.paw[0], sh.paw[1], 0);
      }
    }

    /** Body drop (positive = lower) from lying / crouching / flinching and the gait bounce. */
    _bodyDrop() {
      const sh = this.shape, P = this.pose;
      return P.lie * sh.lieDrop + (1 - P.lie) * (P.crouch * sh.crouchDrop + P.flinch * 5 - P.bounce - P.hop);
    }
  }

  S.Ecology = Ecology;
  S.Animal = Animal;
  S.Group = Group;
  S.BigCat = BigCat;
  S.footCycle = footCycle;
  S.moodGlyph = moodGlyph;
  S.animalUtil = { hexAll(map) { const o = {}; for (const k in map) o[k] = hex(map[k]); return o; } };
})(window.Savanna = window.Savanna || {});
