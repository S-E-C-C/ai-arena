/* ============================================================================
 * animals.js — Wildlife: lions (pride), elephants (herd), leopards (solitary)
 * ----------------------------------------------------------------------------
 * Every animal is a small state machine. Behaviour weights (speed, rest bias,
 * group cohesion, action frequency, climb desire) are recomputed each frame
 * from the CURRENT weather + the continuous season value, so switching either
 * one visibly changes what the animals do — without ever stopping or
 * repositioning them.
 *
 * Real-world habits modelled
 *   Lions    : social pride, slow patrol, long rests (up to 20h/day), group
 *              tightens in the dry season, males roar/scan when alert.
 *   Elephants: matriarchal herd, very slow, calf glued to the matriarch,
 *              frequent drinking (dry season thirst), trunk raise / trumpet,
 *              ears flap faster when hot.
 *   Leopards : solitary and secretive, stalk-crouch then explosive sprint,
 *              cache themselves up an acacia (more often in the dry heat).
 * ==========================================================================*/
(function (root) {
  'use strict';
  const SAV = root.SAV;
  const { TAU, clamp, lerp, smoothstep, approach, Rand, rgb,
    mixInto, copyInto, shadeInto, solveIK, wrapX, wrapDelta } = SAV;

  const ST = {
    WALK: 'walk', REST: 'rest', ALERT: 'alert', DRINK: 'drink',
    TRUMPET: 'trumpet', STALK: 'stalk', SPRINT: 'sprint',
    SEEK_TREE: 'seek', CLIMB: 'climb', PLAY: 'play',
  };

  /* -------------------------------------------------------------- helpers */
  /** one leg: foot follows a stance/swing cycle, knee solved with 2-bone IK */
  function leg(ctx, hx, hy, phase, stride, lift, l1, l2, w, col, bend) {
    const u = ((phase % TAU) + TAU) % TAU;
    let fx, fy;
    if (u < Math.PI) {                 // stance: planted, sliding backwards
      fx = Math.cos(u) * stride * 0.5;
      fy = 0;
    } else {                           // swing: lifts and reaches forward
      const t = (u - Math.PI) / Math.PI;
      fx = -stride * 0.5 + stride * t;
      fy = -lift * Math.sin(t * Math.PI);
    }
    fx += hx;
    const k = solveIK(hx, hy, fx, fy, l1, l2, bend);
    ctx.strokeStyle = col;
    ctx.lineCap = 'round';
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(k.x, k.y);
    ctx.stroke();
    ctx.lineWidth = w * 0.74;
    ctx.beginPath();
    ctx.moveTo(k.x, k.y);
    ctx.lineTo(fx, fy);
    ctx.stroke();
    ctx.lineWidth = w * 0.8;           // paw
    ctx.beginPath();
    ctx.moveTo(fx - w * 0.35, fy);
    ctx.lineTo(fx + w * 0.55, fy);
    ctx.stroke();
  }

  function tuftTail(ctx, x1, y1, cx, cy, x2, y2, w, col, tuftR, tuftCol) {
    ctx.strokeStyle = col;
    ctx.lineCap = 'round';
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.quadraticCurveTo(cx, cy, x2, y2);
    ctx.stroke();
    if (tuftR > 0) {
      ctx.fillStyle = tuftCol;
      ctx.beginPath();
      ctx.ellipse(x2, y2, tuftR, tuftR * 0.8, 0, 0, TAU);
      ctx.fill();
    }
  }

  /* =======================================================================
   * Animal base
   * ===================================================================== */
  let NEXT_ID = 1;

  class Animal {
    constructor(species, opts) {
      this.id = NEXT_ID++;
      this.species = species;
      this.x = opts.x || 0;
      this.z = opts.z === undefined ? 0.6 : opts.z;
      this.lenBase = opts.lenBase || 90;
      this.baseSpeed = opts.baseSpeed || 24;
      this.rand = new Rand(opts.seed || this.id * 7919);
      this.state = ST.WALK;
      this.timer = this.rand.range(1, 6);
      this.walkPhase = this.rand.range(0, TAU);
      this.breath = this.rand.range(0, TAU);
      this.crouch = 0;
      this.crouchTarget = 0;
      this.len = 90;
      this.y = 0;
      this.yLift = 0;
      this.rot = 0;
      this.facing = 1;
      this.dir = 1;
      this.panic = 0;
      this.startle = 0;
      this.group = null;
      this.slotX = 0;
      this.slotZ = 0;
      this.mood = 'walk';
      this.speedNow = 0;
      this.tailPhase = this.rand.range(0, TAU);
      this.earPhase = this.rand.range(0, TAU);
      this.blink = 0;
      this.blinkTimer = this.rand.range(1, 5);
      /* preallocated colour scratch — no allocation while rendering */
      this.c = [];
      for (let i = 0; i < 7; i++) this.c.push([0, 0, 0]);
    }

    halfWidth() { return this.len * 0.55; }

    setState(s, dur) {
      this.state = s;
      this.timer = dur;
    }

    startleBy(a) {
      if (a > this.startle) this.startle = a;
      if (this.state === ST.REST && a > 0.35) this.setState(ST.ALERT, 1.4 + a * 2);
    }

    /** atmospheric perspective + weather light grade, applied to every colour */
    tint(i, base, env) {
      const out = this.c[i];
      shadeInto(out, base, env.light);
      const haze = (1 - this.z) * 0.34 * env.pal.hazeAmt;
      mixInto(out, out, env.pal.haze, haze);
      return out;
    }

    updateCommon(dt, env) {
      this.len = this.lenBase * env.scale * lerp(0.74, 1.12, this.z);
      this.y = env.groundTop + (env.groundBottom - env.groundTop) * this.z;
      this.breath += dt * 1.4;
      this.tailPhase += dt * (1.6 + this.panic * 5);
      this.earPhase += dt * (2.2 + (1 - env.seasonT) * 1.6);
      this.startle = Math.max(0, this.startle - dt * 0.4);

      /* ---- panic: tornado proximity (+ thunder startle) ---------------- */
      const tor = env.tornado;
      let pt = 0;
      if (tor && tor.strength > 0.08) {
        const d = Math.abs(wrapDelta(tor.x - this.x, env.W));
        pt = clamp(1 - d / (env.W * 0.4), 0, 1) * tor.strength;
      }
      pt = Math.max(pt, this.startle * 0.55);
      this.panic = approach(this.panic, pt, 2.4, dt);

      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) { this.blink = 0.16; this.blinkTimer = this.rand.range(2, 7); }
      this.blink = Math.max(0, this.blink - dt);

      this.crouch = approach(this.crouch, this.crouchTarget, 3.2, dt);
    }

    /** Horizontal travel on the cylinder. Panicking animals veer away from
     *  the funnel but always resume their left-to-right migration after. */
    travel(dt, env, speed) {
      let dir = 1;
      const tor = env.tornado;
      if (tor && tor.strength > 0.25 && this.panic > 0.35) {
        const dx = wrapDelta(tor.x - this.x, env.W);
        /* funnel right in front of us? back off instead of running into it */
        if (dx > 0 && dx < 170 * env.scale) dir = -1;
        /* and shuffle in depth to slip past it */
        this.z = clamp(this.z + (tor.z > this.z ? -1 : 1) * 0.1 * dt * this.panic, 0.12, 0.98);
      }
      this.dir = dir;
      this.facing = dir >= 0 ? 1 : -1;
      this.speedNow = speed;
      this.x = wrapX(this.x + speed * dir * dt, env.W);
      /* stride frequency follows ground speed => feet never skate */
      this.walkPhase += (speed / Math.max(1, this.len)) * dt * 7.4;
      return speed;
    }

    /**
     * SEAMLESS LOOP.
     * Positions already live on the cylinder (travel() wraps them), so the
     * only thing left is drawing: an animal whose body overlaps the seam is
     * rendered twice — once leaving at the right edge, once arriving at the
     * left. Nothing ever teleports and nothing is ever hidden, so the full
     * cast is on screen in every single frame.
     * Returns the ghost offset (-W, +W) or 0 when no second pass is needed.
     */
    ghostOffset(env) {
      const pad = this.len * 1.1 + 40;
      if (this.x > env.W - pad) return -env.W;
      if (this.x < pad) return env.W;
      return 0;
    }

    /** soft contact shadow */
    drawShadow(ctx, env, w, h) {
      const sun = clamp(1 - env.weather.cloud * 0.8, 0.18, 1);
      ctx.fillStyle = 'rgba(32,24,14,' + (0.3 * sun + 0.08).toFixed(3) + ')';
      ctx.beginPath();
      ctx.ellipse(0, 0, w, h, 0, 0, TAU);
      ctx.fill();
    }

    /** rain sheen / snow caps, shared by all species */
    weatherCoat(ctx, env, pathFn) {
      if (env.wetness > 0.15) {
        ctx.save();
        ctx.globalAlpha = env.wetness * 0.3;
        ctx.strokeStyle = 'rgba(214,236,255,0.9)';
        ctx.lineWidth = 2.2;
        pathFn(ctx);
        ctx.stroke();
        ctx.restore();
      }
      if (env.snowCover > 0.25 && env.weather.snow > 0.3) {
        ctx.save();
        ctx.globalAlpha = clamp(env.snowCover, 0, 1) * 0.85;
        ctx.strokeStyle = 'rgba(255,255,255,0.95)';
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        pathFn(ctx);
        ctx.stroke();
        ctx.restore();
      }
    }

    moodLabel() { return this.mood; }
  }

  /* =======================================================================
   * LION — pride animal: slow patrol, frequent rest, tight in the dry season
   * ===================================================================== */
  class Lion extends Animal {
    constructor(opts) {
      super('lion', Object.assign({ lenBase: opts.role === 'cub' ? 52 : opts.role === 'male' ? 96 : 86, baseSpeed: 22 }, opts));
      this.role = opts.role || 'female';     // male | female | cub
      this.maneWave = this.rand.range(0, TAU);
      this.roar = 0;
      this.restDepth = 0;
    }

    think(dt, env) {
      const b = env.behav;
      this.timer -= dt;
      this.roar = Math.max(0, this.roar - dt);
      const leader = this.group && this.group.leader === this;

      /* followers inherit the pride's mood — lions do almost everything
         together, which is the single most recognisable lion habit */
      if (!leader && this.group) {
        const L = this.group.leader;
        const near = Math.abs(wrapDelta(this.slotTargetX(env) - this.x, env.W)) < this.len * 1.3;
        if (L.state === ST.REST && near && this.state !== ST.REST && this.timer <= 0) {
          this.setState(ST.REST, L.timer + this.rand.range(-1, 2));
        } else if (L.state !== ST.REST && this.state === ST.REST && L.timer <= 0.6) {
          this.setState(ST.WALK, this.rand.range(4, 9));
        }
      }

      if (this.panic > 0.5) {
        if (this.state !== ST.SPRINT) this.setState(ST.SPRINT, 1.5);
        this.timer = Math.max(this.timer, 0.4);
      } else if (this.startle > 0.3 && this.state === ST.REST) {
        this.setState(ST.ALERT, 1.6);
      }

      if (leader && this.timer <= 0) {
        const r = Math.random();
        const restChance = clamp(0.3 + b.restBias * 0.5, 0.05, 0.8);
        if (this.state === ST.REST) {
          this.setState(ST.WALK, this.rand.range(5, 12));
        } else if (r < restChance) {
          this.setState(ST.REST, this.rand.range(5, 11) * (0.7 + b.restBias));
        } else if (r < restChance + 0.22) {
          this.setState(ST.ALERT, this.rand.range(1.6, 3.4));
        } else if (r < restChance + 0.3 &&
          Math.abs(wrapDelta(this.x - env.water.x, env.W)) < env.water.rx * 1.6) {
          this.setState(ST.DRINK, this.rand.range(3, 6));
        } else {
          this.setState(ST.WALK, this.rand.range(5, 11));
        }
      } else if (!leader && this.timer <= 0 && this.state !== ST.REST) {
        this.setState(ST.WALK, this.rand.range(3, 8));
      }

      if (this.state === ST.ALERT && this.role === 'male' && this.roar <= 0 && Math.random() < dt * 0.9) {
        this.roar = 1.4;
      }

      this.crouchTarget =
        this.state === ST.REST ? 1 :
        this.state === ST.DRINK ? 0.45 :
        this.state === ST.STALK ? 0.5 : 0;

      this.mood =
        this.panic > 0.5 ? 'flee' :
        this.state === ST.REST ? 'rest' :
        this.state === ST.ALERT ? 'alert' :
        this.state === ST.DRINK ? 'drink' :
        this.state === ST.SPRINT ? 'run' : 'walk';
    }

    slotTargetX(env) {
      if (!this.group || this.group.leader === this) return this.x;
      return wrapX(this.group.leader.x + this.slotX * env.behav.cohesion * env.scale, env.W);
    }

    update(dt, env) {
      this.updateCommon(dt, env);
      this.think(dt, env);
      const b = env.behav;
      let sp = this.baseSpeed * env.scale * lerp(0.82, 1.1, this.z) * b.speedMul;
      if (this.state === ST.REST || this.state === ST.DRINK) sp *= 0.0;
      else if (this.state === ST.ALERT) sp *= 0.3;
      else if (this.state === ST.SPRINT) sp *= 3.2;
      sp *= 1 + this.panic * 1.1;

      const leader = !this.group || this.group.leader === this;
      if (leader || this.panic > 0.45) {
        /* the pride scatters when panicking — formation is abandoned until
           the threat passes, then they regroup on the male */
        this.travel(dt, env, sp);
      } else {
        /* steer towards the formation slot: gentle catch-up, never teleport.
           The delta is measured around the cylinder so a pride straddling the
           seam keeps its formation instead of stampeding backwards. */
        const d = wrapDelta(this.slotTargetX(env) - this.x, env.W);
        const base = this.baseSpeed * env.scale * b.speedMul;
        const cap = base * 2.4;
        let v = clamp(d * 1.4, -cap, cap);
        if (this.state === ST.REST || this.state === ST.DRINK) {
          v = Math.abs(d) > this.len * 2 ? clamp(d, -base, base) : 0;
        }
        const tz = clamp(this.group.leader.z + this.slotZ * b.cohesion, 0.14, 0.96);
        this.z = approach(this.z, tz, 0.6, dt);
        const mag = Math.abs(v);
        this.facing = v >= 0 ? 1 : -1;
        this.speedNow = mag;
        this.x = wrapX(this.x + v * dt, env.W);
        this.walkPhase += (mag / Math.max(1, this.len)) * dt * 7.4;
      }
    }

    draw(ctx, env, px) {
      const s = this.len / 100;
      const male = this.role === 'male';
      const cub = this.role === 'cub';
      const fur = this.tint(0, cub ? [222, 190, 140] : male ? [216, 166, 96] : [212, 174, 114], env);
      const dark = this.tint(1, male ? [160, 110, 56] : [162, 124, 74], env);
      const light = this.tint(2, [240, 212, 158], env);
      const belly = this.tint(3, [244, 230, 202], env);
      const mane = this.tint(4, [126, 74, 38], env);
      const maneL = this.tint(5, [168, 108, 52], env);
      const nose = this.tint(6, [66, 44, 36], env);

      ctx.save();
      ctx.translate(px, this.y + this.yLift);
      this.drawShadow(ctx, env, this.len * 0.52, this.len * 0.09);
      ctx.scale(this.facing * s, s);

      const cr = this.crouch;
      const bob = Math.sin(this.walkPhase * 2) * 1.6 * (1 - cr);
      const dy = cr * 26 + bob;
      const stride = lerp(34, 10, cr) * (0.5 + clamp(this.speedNow / (this.baseSpeed * env.scale * 1.6), 0, 1.5));
      const lift = lerp(10, 1, cr) * (this.state === ST.SPRINT ? 1.7 : 1);
      const l1 = 23, l2 = 23;
      const hipF = { x: 26, y: -42 + dy }, hipB = { x: -28, y: -40 + dy };
      const w = cub ? 5 : 7;

      /* --- far legs (darker, behind the body) -------------------------- */
      const farCol = rgb(dark, 1);
      leg(ctx, hipF.x - 6, hipF.y, this.walkPhase + Math.PI, stride, lift, l1, l2, w, farCol, -1);
      leg(ctx, hipB.x - 6, hipB.y, this.walkPhase, stride, lift, l1, l2, w, farCol, 1);

      /* --- tail -------------------------------------------------------- */
      const tw = Math.sin(this.tailPhase) * 10 * (1 - cr * 0.5);
      tuftTail(ctx, -42, -42 + dy, -62, -52 + dy - tw * 0.4, -70 - tw * 0.2, -36 + dy + tw,
        4.5, rgb(fur, 1), cub ? 3 : 5, rgb(male ? mane : dark, 1));

      /* --- body -------------------------------------------------------- */
      ctx.save();
      ctx.translate(0, dy);
      const bodyPath = (c) => {
        c.beginPath();
        c.moveTo(-44, -36);
        c.bezierCurveTo(-44, -50, -20, -52, 2, -53);
        c.bezierCurveTo(18, -54, 28, -52, 36, -46);     // withers
        c.bezierCurveTo(42, -42, 42, -34, 38, -28);     // chest
        c.bezierCurveTo(26, -24, 6, -23, -14, -25);     // belly
        c.bezierCurveTo(-32, -26, -44, -28, -44, -36);
        c.closePath();
      };
      const g = ctx.createLinearGradient(0, -56, 0, -20);
      g.addColorStop(0, rgb(light, 1));
      g.addColorStop(0.42, rgb(fur, 1));
      g.addColorStop(1, rgb(dark, 1));
      ctx.fillStyle = g;
      bodyPath(ctx);
      ctx.fill();
      /* belly highlight */
      ctx.fillStyle = rgb(belly, 0.5);
      ctx.beginPath();
      ctx.ellipse(6, -27, 22, 5, 0, 0, TAU);
      ctx.fill();
      /* shoulder + haunch definition */
      ctx.strokeStyle = rgb(dark, 0.35);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-30, -46);
      ctx.quadraticCurveTo(-24, -36, -28, -28);
      ctx.moveTo(24, -48);
      ctx.quadraticCurveTo(20, -38, 24, -29);
      ctx.stroke();
      this.weatherCoat(ctx, env, (c) => {
        c.beginPath();
        c.moveTo(-42, -40);
        c.bezierCurveTo(-20, -53, 16, -55, 36, -47);
      });
      ctx.restore();

      /* --- near legs --------------------------------------------------- */
      const nearCol = rgb(fur, 1);
      leg(ctx, hipF.x, hipF.y, this.walkPhase, stride, lift, l1, l2, w, nearCol, -1);
      leg(ctx, hipB.x, hipB.y, this.walkPhase + Math.PI, stride, lift, l1, l2, w, nearCol, 1);

      /* --- head -------------------------------------------------------- */
      const alertLift = this.state === ST.ALERT ? -6 : 0;
      const drinkDip = this.state === ST.DRINK ? 18 : 0;
      const hx = 48, hy = -54 + dy + cr * 4 + alertLift + drinkDip + Math.sin(this.breath) * 0.7;
      ctx.save();
      ctx.translate(hx, hy);
      /* neck */
      ctx.fillStyle = rgb(fur, 1);
      ctx.beginPath();
      ctx.moveTo(-14, 10);
      ctx.quadraticCurveTo(-6, 2, 2, 2);
      ctx.lineTo(2, 14);
      ctx.quadraticCurveTo(-6, 16, -16, 20);
      ctx.closePath();
      ctx.fill();
      if (male) {
        /* mane: ring of tapered strands, gently wind-blown */
        const strands = 17;
        for (let i = 0; i < strands; i++) {
          const a = (i / strands) * TAU;
          const wav = Math.sin(this.maneWave + i * 0.8 + env.time * 1.6) * (1 + env.wind * 3);
          const r0 = 10, r1 = 20 + Math.sin(i * 2.3) * 3 + wav * 0.8;
          ctx.strokeStyle = rgb(i % 2 ? mane : maneL, 1);
          ctx.lineWidth = 6.5;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0 + 1);
          ctx.lineTo(Math.cos(a) * r1 - 2, Math.sin(a) * r1 + 2);
          ctx.stroke();
        }
      }
      /* skull */
      const hg = ctx.createRadialGradient(-2, -5, 1, 0, 0, 15);
      hg.addColorStop(0, rgb(light, 1));
      hg.addColorStop(1, rgb(fur, 1));
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.ellipse(0, 0, 12.5, 11.5, 0, 0, TAU);
      ctx.fill();
      /* muzzle */
      ctx.fillStyle = rgb(belly, 1);
      ctx.beginPath();
      ctx.ellipse(9, 3.5, 7, 5.5, 0, 0, TAU);
      ctx.fill();
      /* ears */
      ctx.fillStyle = rgb(dark, 1);
      const eFlick = Math.sin(this.earPhase) * 1.2;
      ctx.beginPath();
      ctx.ellipse(-5, -11 + eFlick * 0.3, 4.2, 3.4, -0.5, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(5, -11.5 - eFlick * 0.3, 3.8, 3.2, 0.4, 0, TAU);
      ctx.fill();
      /* eye + nose */
      const eyeOpen = this.state === ST.REST ? 0.25 : this.blink > 0 ? 0.2 : 1;
      ctx.fillStyle = 'rgba(28,20,14,0.9)';
      ctx.beginPath();
      ctx.ellipse(5.5, -2.5, 1.8, 1.9 * eyeOpen, 0, 0, TAU);
      ctx.fill();
      if (eyeOpen > 0.6) {
        ctx.fillStyle = 'rgba(255,214,120,0.95)';
        ctx.beginPath();
        ctx.ellipse(5.9, -3.1, 0.8, 0.8, 0, 0, TAU);
        ctx.fill();
      }
      ctx.fillStyle = rgb(nose, 1);
      ctx.beginPath();
      ctx.moveTo(14.5, 1.6);
      ctx.lineTo(16.6, 3.2);
      ctx.lineTo(14.2, 4.4);
      ctx.closePath();
      ctx.fill();
      /* roar: open jaw + sound rings */
      if (this.roar > 0) {
        const o = Math.sin((1.4 - this.roar) * 7) * 0.5 + 0.5;
        ctx.fillStyle = 'rgba(120,48,46,0.95)';
        ctx.beginPath();
        ctx.ellipse(12, 7 + o * 1.5, 5, 2 + o * 3, 0.2, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,248,230,' + (0.5 * this.roar).toFixed(2) + ')';
        ctx.lineWidth = 1.4;
        for (let i = 0; i < 3; i++) {
          const rr = 14 + i * 9 + (1.4 - this.roar) * 22;
          ctx.beginPath();
          ctx.arc(16, 6, rr, -0.6, 0.6);
          ctx.stroke();
        }
      }
      /* whiskers */
      ctx.strokeStyle = 'rgba(255,255,255,0.4)';
      ctx.lineWidth = 0.6;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.moveTo(12, 2 + i);
        ctx.lineTo(21, -1 + i * 2.2);
        ctx.stroke();
      }
      ctx.restore();
      ctx.restore();
    }
  }

  /* =======================================================================
   * ELEPHANT — herd animal: huge, slow, drinks often, trunk + ear language
   * ===================================================================== */
  class Elephant extends Animal {
    constructor(opts) {
      super('elephant', Object.assign(
        { lenBase: opts.role === 'calf' ? 74 : opts.role === 'matriarch' ? 142 : 130, baseSpeed: 14 }, opts));
      this.role = opts.role || 'adult';
      this.trunk = 0;          // -1 = drinking, 0 = relaxed, +1 = raised
      this.trunkTarget = 0;
      this.thirst = this.rand.range(0.2, 0.8);
      this.drinkT = 0;
    }

    think(dt, env) {
      const b = env.behav;
      this.timer -= dt;
      const calf = this.role === 'calf';
      const leader = this.group && this.group.leader === this;

      /* thirst climbs faster in the dry season heat */
      this.thirst = clamp(this.thirst + dt * (0.012 + (1 - env.seasonT) * 0.03), 0, 1.4);

      if (this.panic > 0.55) {
        if (this.state !== ST.SPRINT) this.setState(ST.SPRINT, 1.6);
        this.timer = Math.max(this.timer, 0.5);
      }

      if (this.timer <= 0) {
        const atWater = Math.abs(wrapDelta(this.x - env.water.x, env.W)) < env.water.rx * 1.5;
        const nearPuddle = this.nearestPuddle(env);
        if (this.state === ST.DRINK) {
          this.thirst = 0;
          this.setState(ST.WALK, this.rand.range(5, 11));
        } else if ((atWater || nearPuddle) && this.thirst > 0.45) {
          this.setState(ST.DRINK, this.rand.range(4, 8) * (1 + (1 - env.seasonT) * 0.5));
        } else if (Math.random() < 0.22 * b.activity) {
          this.setState(ST.TRUMPET, this.rand.range(1.6, 2.8));
        } else if (calf && env.seasonT > 0.5 && Math.random() < 0.3) {
          this.setState(ST.PLAY, this.rand.range(1.5, 3));
        } else if (Math.random() < b.restBias * 0.18) {
          this.setState(ST.REST, this.rand.range(3, 7));
        } else {
          this.setState(ST.WALK, this.rand.range(6, 14));
        }
      }

      this.trunkTarget =
        this.state === ST.DRINK ? -1 :
        this.state === ST.TRUMPET ? 1 :
        this.panic > 0.5 ? 0.75 :
        Math.sin(env.time * 0.5 + this.earPhase) * 0.16;
      this.trunk = approach(this.trunk, this.trunkTarget, 2.4, dt);

      if (this.state === ST.DRINK) {
        this.drinkT += dt;
        /* ripples where the trunk meets the water */
        if (this.drinkT > 0.35) {
          this.drinkT = 0;
          const wx = this.x + this.facing * this.len * 0.52;
          if (Math.abs(wrapDelta(this.x - env.water.x, env.W)) < env.water.rx * 1.6) {
            env.world.spawnRipple(clamp(wx, env.water.x - env.water.rx, env.water.x + env.water.rx),
              env.water.y + this.rand.jit(env.water.ry * 0.5), env.water.rx * 0.3);
          }
        }
      }

      this.crouchTarget = this.state === ST.REST ? 0.35 : this.state === ST.DRINK ? 0.3 : 0;
      this.mood =
        this.panic > 0.5 ? 'flee' :
        this.state === ST.DRINK ? 'drink' :
        this.state === ST.TRUMPET ? 'trumpet' :
        this.state === ST.REST ? 'rest' :
        this.state === ST.PLAY ? 'play' : 'walk';
    }

    nearestPuddle(env) {
      const pd = env.puddles;
      for (let i = 0; i < pd.length; i++) {
        if (pd[i].used && pd[i].wet > 0.4 &&
          Math.abs(wrapDelta(pd[i].x - this.x, env.W)) < pd[i].w * 1.6) return true;
      }
      return false;
    }

    update(dt, env) {
      this.updateCommon(dt, env);
      this.think(dt, env);
      const b = env.behav;
      let sp = this.baseSpeed * env.scale * lerp(0.84, 1.08, this.z) * b.speedMul;
      if (this.state === ST.DRINK || this.state === ST.REST) sp = 0;
      else if (this.state === ST.TRUMPET) sp *= 0.25;
      else if (this.state === ST.SPRINT) sp *= 2.4;
      else if (this.state === ST.PLAY) sp *= 1.9;
      sp *= 1 + this.panic * 1.3;

      const leader = !this.group || this.group.leader === this;
      if (!leader) {
        const tx = this.group.leader.x + this.slotX * b.cohesion * env.scale;
        const d = wrapDelta(tx - this.x, env.W);
        const base = this.baseSpeed * env.scale * b.speedMul;
        const cap = base * 2.6;
        let v = clamp(d * 1.3, -cap, cap);
        if (this.state === ST.DRINK || this.state === ST.REST) v = Math.abs(d) > this.len * 2.2 ? clamp(d, -base, base) : 0;
        if (this.state === ST.PLAY) v += Math.sin(env.time * 4 + this.earPhase) * base * 1.6;
        const tz = clamp(this.group.leader.z + this.slotZ * b.cohesion, 0.14, 0.96);
        this.z = approach(this.z, tz, 0.55, dt);
        this.facing = v >= 0 ? 1 : -1;
        this.speedNow = Math.abs(v);
        this.x = wrapX(this.x + v * dt, env.W);
        this.walkPhase += (Math.abs(v) / Math.max(1, this.len)) * dt * 6.4;
      } else {
        /* the matriarch steers the herd towards water when thirsty */
        if (this.thirst > 0.6 && this.state === ST.WALK) {
          const dx = wrapDelta(env.water.x - this.x, env.W);
          if (dx > 0 && dx < env.W * 0.5) sp *= 1.25;
        }
        this.travel(dt, env, sp);
      }
    }

    draw(ctx, env, px) {
      const s = this.len / 100;
      const calf = this.role === 'calf';
      const skin = this.tint(0, [138, 142, 150], env);
      const dark = this.tint(1, [88, 92, 102], env);
      const light = this.tint(2, [182, 186, 194], env);
      const ivory = this.tint(3, [240, 234, 216], env);
      const inner = this.tint(4, [152, 128, 128], env);

      ctx.save();
      ctx.translate(px, this.y + this.yLift);
      this.drawShadow(ctx, env, this.len * 0.5, this.len * 0.095);
      ctx.scale(this.facing * s, s);

      const cr = this.crouch;
      const bob = Math.sin(this.walkPhase * 2) * 1.3;
      const dy = cr * 10 + bob;
      const headScale = calf ? 1.18 : 1;
      const stride = 26 * (0.45 + clamp(this.speedNow / (this.baseSpeed * env.scale * 1.4), 0, 1.6));
      const lift = this.state === ST.SPRINT || this.state === ST.PLAY ? 9 : 5;
      const l1 = 24, l2 = 22, wLeg = calf ? 11 : 14;
      const hipF = 32, hipB = -30, hipY = -46 + dy;

      /* far legs */
      ctx.strokeStyle = rgb(dark, 1);
      leg(ctx, hipF - 7, hipY, this.walkPhase + Math.PI, stride, lift, l1, l2, wLeg, rgb(dark, 1), -1);
      leg(ctx, hipB - 7, hipY, this.walkPhase, stride, lift, l1, l2, wLeg, rgb(dark, 1), 1);

      /* tail */
      const tw = Math.sin(this.tailPhase * 1.2) * 6;
      tuftTail(ctx, -46, -62 + dy, -54, -44 + dy, -52 + tw * 0.4, -26 + dy, 3.4, rgb(dark, 1), 3, rgb(dark, 1));

      ctx.save();
      ctx.translate(0, dy);
      /* ---- body: concave back, shoulder hump, heavy belly ------------- */
      const bodyPath = (c) => {
        c.beginPath();
        c.moveTo(-48, -52);
        c.bezierCurveTo(-48, -70, -36, -80, -18, -80);  // rump
        c.bezierCurveTo(-2, -80, 2, -74, 12, -75);      // dipped back
        c.bezierCurveTo(26, -77, 38, -72, 44, -62);     // shoulder hump
        c.bezierCurveTo(50, -52, 48, -40, 42, -32);
        c.bezierCurveTo(24, -26, -16, -26, -34, -30);
        c.bezierCurveTo(-46, -34, -48, -42, -48, -52);
        c.closePath();
      };
      const g = ctx.createLinearGradient(0, -82, 0, -26);
      g.addColorStop(0, rgb(light, 1));
      g.addColorStop(0.4, rgb(skin, 1));
      g.addColorStop(1, rgb(dark, 1));
      ctx.fillStyle = g;
      bodyPath(ctx);
      ctx.fill();
      /* wrinkles */
      ctx.strokeStyle = rgb(dark, 0.3);
      ctx.lineWidth = 1.3;
      for (let i = 0; i < 5; i++) {
        const x = -34 + i * 15;
        ctx.beginPath();
        ctx.moveTo(x, -74 + Math.sin(i) * 3);
        ctx.quadraticCurveTo(x + 4, -52, x - 2, -32);
        ctx.stroke();
      }
      this.weatherCoat(ctx, env, (c) => {
        c.beginPath();
        c.moveTo(-44, -66);
        c.bezierCurveTo(-30, -80, 20, -78, 42, -62);
      });
      ctx.restore();

      /* near legs */
      leg(ctx, hipF, hipY, this.walkPhase, stride, lift, l1, l2, wLeg, rgb(skin, 1), -1);
      leg(ctx, hipB, hipY, this.walkPhase + Math.PI, stride, lift, l1, l2, wLeg, rgb(skin, 1), 1);

      /* ---- head + trunk ---------------------------------------------- */
      ctx.save();
      ctx.translate(48, -60 + dy + cr * 6);
      ctx.scale(headScale, headScale);
      /* ear: flaps faster when hot (dry + clear), slow when cool/rainy */
      const heat = clamp((1 - env.seasonT) * 1.2 + (1 - env.weather.cloud) * 0.5, 0.25, 1.6);
      const flap = Math.sin(this.earPhase * (0.9 + heat)) * (0.1 + heat * 0.16) + this.panic * 0.25;
      ctx.save();
      ctx.translate(-6, -4);
      ctx.rotate(flap * 0.5);
      const eg = ctx.createLinearGradient(-16, 0, 16, 0);
      eg.addColorStop(0, rgb(dark, 1));
      eg.addColorStop(1, rgb(skin, 1));
      ctx.fillStyle = eg;
      ctx.beginPath();
      ctx.moveTo(2, -18);
      ctx.bezierCurveTo(-20, -22, -28, -4, -20, 16);
      ctx.bezierCurveTo(-12, 26, 2, 20, 6, 8);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = rgb(dark, 0.4);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
      /* skull */
      const hg = ctx.createRadialGradient(4, -8, 2, 2, 0, 22);
      hg.addColorStop(0, rgb(light, 1));
      hg.addColorStop(1, rgb(skin, 1));
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.moveTo(-4, -18);
      ctx.bezierCurveTo(12, -22, 20, -12, 19, 0);
      ctx.bezierCurveTo(18, 10, 10, 16, 0, 15);
      ctx.bezierCurveTo(-8, 13, -8, -6, -4, -18);
      ctx.closePath();
      ctx.fill();
      /* eye */
      const eo = this.state === ST.REST ? 0.3 : this.blink > 0 ? 0.2 : 1;
      ctx.fillStyle = 'rgba(40,28,20,0.9)';
      ctx.beginPath();
      ctx.ellipse(10, -2, 1.9, 2 * eo, 0, 0, TAU);
      ctx.fill();
      /* tusks */
      ctx.strokeStyle = rgb(ivory, 1);
      ctx.lineCap = 'round';
      ctx.lineWidth = calf ? 1.6 : 3.4;
      for (let i = 0; i < 2; i++) {
        const o = i * 2.4;
        ctx.beginPath();
        ctx.moveTo(10 + o, 10);
        ctx.quadraticCurveTo(20 + o, 18, 24 + o, 12);
        ctx.stroke();
      }
      /* trunk: sampled bezier, tapering, pose-driven */
      const tp = this.trunk;
      const segs = 9;
      const bx = 12, by = 12;
      /* control points morph between drink (down), relax (S), trumpet (up) */
      const c1x = lerp(lerp(22, 20, 0.5), 26, 0.5), c1y = 26;
      const tipX = lerp(lerp(18, 26, smoothstep(tp * 0.5 + 0.5)), 34, clamp(tp, 0, 1));
      const tipY = tp < 0 ? lerp(48, 62, -tp) : lerp(48, -26, tp);
      const midX = tp < 0 ? 24 : lerp(24, 40, clamp(tp, 0, 1));
      const midY = tp < 0 ? lerp(30, 40, -tp) : lerp(30, 4, clamp(tp, 0, 1));
      ctx.strokeStyle = rgb(skin, 1);
      ctx.lineCap = 'round';
      for (let i = 0; i < segs; i++) {
        const t0 = i / segs, t1 = (i + 1) / segs;
        const p0 = bez(bx, by, midX, midY, tipX, tipY, t0);
        const p1 = bez(bx, by, midX, midY, tipX, tipY, t1);
        ctx.lineWidth = lerp(calf ? 7 : 9, calf ? 2.4 : 3, t0);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
        if (i % 2 === 0) {
          ctx.strokeStyle = rgb(dark, 0.22);
          ctx.lineWidth = lerp(calf ? 7 : 9, calf ? 2.4 : 3, t0) * 0.9;
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
          ctx.strokeStyle = rgb(skin, 1);
        }
      }
      /* trumpet puff + sound arcs */
      if (this.state === ST.TRUMPET && tp > 0.5) {
        const tipp = bez(bx, by, midX, midY, tipX, tipY, 1);
        ctx.strokeStyle = 'rgba(255,255,255,0.4)';
        ctx.lineWidth = 1.6;
        for (let i = 0; i < 3; i++) {
          const rr = 6 + i * 6 + Math.sin(env.time * 6) * 2;
          ctx.beginPath();
          ctx.arc(tipp.x + 4, tipp.y - 4, rr, -1.1, 0.4);
          ctx.stroke();
        }
      }
      /* water spray when drinking */
      if (this.state === ST.DRINK && tp < -0.6) {
        ctx.fillStyle = 'rgba(190,226,240,0.55)';
        for (let i = 0; i < 4; i++) {
          const a = env.time * 7 + i * 1.7;
          ctx.beginPath();
          ctx.ellipse(tipX + Math.sin(a) * 4, tipY - 3 + Math.cos(a) * 3, 1.8, 1.4, 0, 0, TAU);
          ctx.fill();
        }
      }
      ctx.restore();
      ctx.restore();
    }
  }

  function bez(x0, y0, cx, cy, x1, y1, t) {
    const mt = 1 - t;
    _bz.x = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
    _bz.y = mt * mt * y0 + 2 * mt * t * cy + t * t * y1;
    return _bz;
  }
  const _bz = { x: 0, y: 0 };

  /* =======================================================================
   * LEOPARD — solitary, secretive, fast bursts, climbs acacias
   * ===================================================================== */
  class Leopard extends Animal {
    constructor(opts) {
      super('leopard', Object.assign({ lenBase: 86, baseSpeed: 48 }, opts));
      this.climb = 0;           // 0 = ground, 1 = perched
      this.climbTarget = 0;
      this.tree = null;
      this.perchTimer = 0;
      this.groundX = this.x;
      /* deterministic rosette field in body-local coordinates */
      this.spots = [];
      const r = this.rand;
      for (let i = 0; i < 26; i++) {
        this.spots.push({
          x: r.range(-40, 36), y: r.range(-50, -22),
          s: r.range(2.2, 4.4), a: r.range(0, TAU),
        });
      }
      this.legSpots = [];
      for (let i = 0; i < 8; i++) this.legSpots.push({ x: r.range(-32, 30), y: r.range(-20, -6), s: r.range(1.4, 2.4) });
    }

    think(dt, env) {
      const b = env.behav;
      this.timer -= dt;

      /* ---- climbing state machine ---------------------------------- */
      if (this.state === ST.CLIMB) {
        if (this.climbTarget > 0.5 && this.climb > 0.985) {
          this.perchTimer -= dt;
          /* dry-season leopards lounge in the branches far longer */
          if (this.perchTimer <= 0 || this.panic > 0.6) this.climbTarget = 0;
        } else if (this.climbTarget < 0.5 && this.climb < 0.015) {
          /* release the tree so the other leopard may use it */
          if (this.tree && this.tree.occupied === this) this.tree.occupied = null;
          this.tree = null;
          this.setState(ST.WALK, this.rand.range(3, 7));
        }
        this.mood = this.climb > 0.9 ? 'perch' : 'climb';
        this.crouchTarget = 0;
        return;
      }

      if (this.panic > 0.5) {
        if (this.state !== ST.SPRINT) this.setState(ST.SPRINT, 1.8);
        this.timer = Math.max(this.timer, 0.5);
      }

      if (this.state === ST.SEEK_TREE) {
        if (!this.tree) this.setState(ST.WALK, 2);
        else if (this.tree.occupied && this.tree.occupied !== this) {
          this.tree = null;
          this.setState(ST.WALK, 3);
        } else if (Math.abs(wrapDelta(this.x - this.tree.x, env.W)) < 5 * env.scale) {
          this.groundX = this.x;
          this.state = ST.CLIMB;
          this.climbTarget = 1;
          this.perchTimer = this.rand.range(3.5, 9) * (1 + (1 - env.seasonT) * 1.1);
        } else if (this.timer <= 0) {
          if (this.tree.occupied === this) this.tree.occupied = null;
          this.tree = null;
          this.setState(ST.WALK, 3);
        }
        this.mood = 'seek';
        return;
      }

      if (this.timer <= 0) {
        const r = Math.random();
        if (this.state === ST.STALK && r < 0.6) {
          this.setState(ST.SPRINT, this.rand.range(1.1, 2.3));   // ambush!
        } else if (r < 0.26 * b.climbBias) {
          const t = this.pickTree(env);
          if (t) {
            this.tree = t;
            this.setState(ST.SEEK_TREE, 14);
          } else this.setState(ST.WALK, this.rand.range(3, 6));
        } else if (r < 0.26 * b.climbBias + 0.3) {
          this.setState(ST.STALK, this.rand.range(2.5, 6));
        } else if (r < 0.26 * b.climbBias + 0.42 * b.activity) {
          this.setState(ST.SPRINT, this.rand.range(1, 2));
        } else if (r < 0.26 * b.climbBias + 0.42 * b.activity + b.restBias * 0.14) {
          this.setState(ST.REST, this.rand.range(3, 6));
        } else {
          this.setState(ST.WALK, this.rand.range(3, 8));
        }
      }

      this.crouchTarget = this.state === ST.STALK ? 0.62 : this.state === ST.REST ? 1 : 0;
      this.mood =
        this.panic > 0.5 ? 'flee' :
        this.state === ST.STALK ? 'stalk' :
        this.state === ST.SPRINT ? 'run' :
        this.state === ST.REST ? 'rest' : 'walk';
    }

    /** nearest climbable acacia ahead of us, at a compatible depth */
    pickTree(env) {
      const trees = env.trees;
      let best = null, bestD = 1e9;
      for (let i = 0; i < trees.length; i++) {
        const t = trees[i];
        const d = wrapDelta(t.x - this.x, env.W);     // "ahead" around the loop
        if (d < this.len * 0.4 || d > env.W * 0.45) continue;
        if (Math.abs(t.z - this.z) > 0.42) continue;
        if (t.occupied && t.occupied !== this) continue;
        if (d < bestD) { bestD = d; best = t; }
      }
      if (best) best.occupied = this;
      return best;
    }

    update(dt, env) {
      this.updateCommon(dt, env);
      this.think(dt, env);
      const b = env.behav;

      if (this.state === ST.CLIMB && this.tree) {
        /* ---- vertical climb animation -------------------------------
         * climb 0..1 drives: height along the trunk, body rotation (vertical
         * mid-climb, horizontal on the branch) and a slight lateral slide
         * onto the branch. Nothing else moves, so the tree stays put. */
        const rate = this.climbTarget > 0.5 ? 0.9 : 1.2;
        this.climb = approach(this.climb, this.climbTarget, rate, dt);
        const e = smoothstep(this.climb);
        this.z = approach(this.z, this.tree.z, 1.2, dt);
        /* groundX was captured right next to the trunk, so this short lerp
           never crosses the seam */
        this.x = wrapX(lerp(this.groundX, this.groundX +
          wrapDelta(this.tree.x + this.len * 0.1 - this.groundX, env.W), e), env.W);
        this.yLift = -this.tree.climbTop * e;
        this.rot = -1.15 * Math.sin(e * Math.PI);        // upright mid-trunk
        this.walkPhase += dt * (this.climbTarget > 0.5 ? 9 : 7) *
          (this.climb > 0.98 || this.climb < 0.02 ? 0 : 1);
        this.facing = 1;
        this.speedNow = 0;
        if (this.tree) this.tree.occupied = this;
        return;
      }
      this.yLift = approach(this.yLift, 0, 6, dt);
      this.rot = approach(this.rot, 0, 6, dt);
      if (this.tree && this.state !== ST.SEEK_TREE) {
        if (this.tree.occupied === this) this.tree.occupied = null;
        this.tree = null;
      }

      let sp = this.baseSpeed * env.scale * lerp(0.8, 1.12, this.z) * b.speedMul;
      if (this.state === ST.STALK) sp *= 0.3;
      else if (this.state === ST.SPRINT) sp *= 2.6;
      else if (this.state === ST.REST) sp = 0;
      else if (this.state === ST.SEEK_TREE) sp *= 1.3;
      else sp *= 0.72;
      sp *= 1 + this.panic * 0.9;

      if (this.state === ST.SEEK_TREE && this.tree) {
        const d = wrapDelta(this.tree.x - this.x, env.W);
        const v = clamp(d * 2.2, -sp, sp);
        this.facing = v >= 0 ? 1 : -1;
        this.x = wrapX(this.x + v * dt, env.W);
        this.speedNow = Math.abs(v);
        this.walkPhase += (Math.abs(v) / Math.max(1, this.len)) * dt * 7.4;
        this.z = approach(this.z, this.tree.z, 0.7, dt);
      } else {
        this.travel(dt, env, sp);
      }
    }

    draw(ctx, env, px) {
      const s = this.len / 100;
      const fur = this.tint(0, [232, 194, 118], env);
      const dark = this.tint(1, [186, 142, 70], env);
      const light = this.tint(2, [248, 228, 172], env);
      const belly = this.tint(3, [250, 244, 226], env);
      const spot = this.tint(4, [48, 36, 26], env);

      ctx.save();
      ctx.translate(px, this.y + this.yLift);
      if (this.climb < 0.1) this.drawShadow(ctx, env, this.len * 0.46, this.len * 0.075);
      ctx.rotate(this.rot * this.facing);
      ctx.scale(this.facing * s, s);
      /* stalking leopards sink into the grass and dim down */
      ctx.globalAlpha = this.state === ST.STALK ? 0.82 : 1;

      const cr = this.crouch;
      const bob = Math.sin(this.walkPhase * 2) * 1.5 * (1 - cr);
      const dy = cr * 15 + bob;
      const spMul = clamp(this.speedNow / (this.baseSpeed * env.scale), 0, 2.2);
      const stride = lerp(30, 8, cr) * (0.55 + spMul * 0.6);
      const lift = lerp(9, 2, cr) * (this.state === ST.SPRINT ? 1.9 : 1);
      const l1 = 17, l2 = 17, w = 5;
      const hipY = -30 + dy;
      const perched = this.climb > 0.9;

      /* far legs */
      const legPhase = perched ? 0 : this.walkPhase;
      leg(ctx, 22, hipY, legPhase + Math.PI, stride, lift, l1, l2, w, rgb(dark, 1), -1);
      leg(ctx, -24, hipY, legPhase, stride, lift, l1, l2, w, rgb(dark, 1), 1);

      /* ---- long tail: dangles when perched, counterweights when running */
      const dangle = this.climb > 0.5 ? this.climb : 0;
      const tsw = Math.sin(this.tailPhase) * (6 + spMul * 6);
      ctx.strokeStyle = rgb(fur, 1);
      ctx.lineCap = 'round';
      ctx.lineWidth = 4.4;
      ctx.beginPath();
      ctx.moveTo(-34, -28 + dy);
      if (dangle > 0.4) {
        ctx.bezierCurveTo(-56, -26 + dy, -72, -4 + dy + tsw * 0.3, -66, 26 + dy);
      } else {
        ctx.bezierCurveTo(-54, -36 + dy - tsw * 0.5, -72, -42 + dy - tsw, -82, -26 + dy + tsw * 0.6);
      }
      ctx.stroke();
      /* tail rings + white tip */
      ctx.strokeStyle = rgb(spot, 0.85);
      ctx.lineWidth = 2.6;
      for (let i = 0; i < 4; i++) {
        const t = 0.35 + i * 0.16;
        const p = dangle > 0.4
          ? cubic(-34, -28 + dy, -56, -26 + dy, -72, -4 + dy, -66, 26 + dy, t)
          : cubic(-34, -28 + dy, -54, -36 + dy, -72, -42 + dy, -82, -26 + dy + tsw * 0.6, t);
        ctx.beginPath();
        ctx.moveTo(p.x - 1.6, p.y - 1.6);
        ctx.lineTo(p.x + 1.6, p.y + 1.6);
        ctx.stroke();
      }

      /* ---- body with clipped rosettes -------------------------------- */
      ctx.save();
      ctx.translate(0, dy);
      const bodyPath = (c) => {
        c.beginPath();
        c.moveTo(-36, -24);
        c.bezierCurveTo(-38, -34, -22, -40, -2, -40);
        c.bezierCurveTo(14, -40, 26, -38, 34, -33);
        c.bezierCurveTo(40, -29, 40, -22, 34, -19);
        c.bezierCurveTo(20, -16, -4, -15, -20, -17);
        c.bezierCurveTo(-30, -18, -35, -19, -36, -24);
        c.closePath();
      };
      const g = ctx.createLinearGradient(0, -42, 0, -14);
      g.addColorStop(0, rgb(light, 1));
      g.addColorStop(0.45, rgb(fur, 1));
      g.addColorStop(1, rgb(belly, 1));
      ctx.fillStyle = g;
      bodyPath(ctx);
      ctx.fill();
      ctx.save();
      bodyPath(ctx);
      ctx.clip();
      /* rosettes: broken dark rings with a warm centre — the leopard's
         signature (vs. a jaguar's dotted rosette or a cheetah's solid spot) */
      for (let i = 0; i < this.spots.length; i++) {
        const sp2 = this.spots[i];
        ctx.strokeStyle = rgb(spot, 0.78);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.ellipse(sp2.x, sp2.y, sp2.s, sp2.s * 0.78, sp2.a, 0.4, 5.6);
        ctx.stroke();
        ctx.fillStyle = rgb(dark, 0.5);
        ctx.beginPath();
        ctx.ellipse(sp2.x, sp2.y, sp2.s * 0.42, sp2.s * 0.34, sp2.a, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
      this.weatherCoat(ctx, env, (c) => {
        c.beginPath();
        c.moveTo(-34, -28);
        c.bezierCurveTo(-18, -41, 16, -41, 34, -32);
      });
      ctx.restore();

      /* near legs */
      leg(ctx, 26, hipY, legPhase, stride, lift, l1, l2, w, rgb(fur, 1), -1);
      leg(ctx, -20, hipY, legPhase + Math.PI, stride, lift, l1, l2, w, rgb(fur, 1), 1);
      /* leg spots */
      ctx.fillStyle = rgb(spot, 0.5);
      for (let i = 0; i < this.legSpots.length; i++) {
        const ls = this.legSpots[i];
        ctx.beginPath();
        ctx.ellipse(ls.x, ls.y + dy, ls.s, ls.s * 0.8, 0, 0, TAU);
        ctx.fill();
      }

      /* ---- head ------------------------------------------------------- */
      const stalkDip = this.state === ST.STALK ? 5 : 0;
      ctx.save();
      ctx.translate(42, -36 + dy + cr * 10 + stalkDip);
      /* neck */
      ctx.fillStyle = rgb(fur, 1);
      ctx.beginPath();
      ctx.moveTo(-12, 2);
      ctx.quadraticCurveTo(-4, -2, 2, -1);
      ctx.lineTo(2, 9);
      ctx.quadraticCurveTo(-6, 11, -14, 12);
      ctx.closePath();
      ctx.fill();
      const hg = ctx.createRadialGradient(-1, -4, 1, 0, 0, 13);
      hg.addColorStop(0, rgb(light, 1));
      hg.addColorStop(1, rgb(fur, 1));
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.ellipse(0, 0, 11, 9.5, 0, 0, TAU);
      ctx.fill();
      /* muzzle */
      ctx.fillStyle = rgb(belly, 1);
      ctx.beginPath();
      ctx.ellipse(8, 3, 5.4, 4.2, 0, 0, TAU);
      ctx.fill();
      /* ears (rounded, black-backed) */
      ctx.fillStyle = rgb(spot, 0.9);
      ctx.beginPath();
      ctx.ellipse(-4, -9, 3.6, 3.2, -0.4, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(5, -9, 3.4, 3, 0.3, 0, TAU);
      ctx.fill();
      ctx.fillStyle = rgb(fur, 1);
      ctx.beginPath();
      ctx.ellipse(-4, -8.4, 2, 1.8, -0.4, 0, TAU);
      ctx.fill();
      /* face spots */
      ctx.fillStyle = rgb(spot, 0.6);
      for (let i = 0; i < 6; i++) {
        const a = i * 1.05;
        ctx.beginPath();
        ctx.ellipse(-2 + Math.cos(a) * 6, -2 + Math.sin(a) * 5, 1.1, 1, 0, 0, TAU);
        ctx.fill();
      }
      /* eyes: pale green, narrowed while stalking */
      const eo = this.state === ST.REST ? 0.3 : this.blink > 0 ? 0.2 : this.state === ST.STALK ? 0.6 : 1;
      ctx.fillStyle = 'rgba(206,230,150,0.95)';
      ctx.beginPath();
      ctx.ellipse(5, -2.6, 2, 1.9 * eo, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(24,20,14,0.95)';
      ctx.beginPath();
      ctx.ellipse(5.4, -2.6, 0.7, 1.7 * eo, 0, 0, TAU);
      ctx.fill();
      /* nose */
      ctx.fillStyle = 'rgba(186,120,116,0.95)';
      ctx.beginPath();
      ctx.moveTo(12, 1.2);
      ctx.lineTo(13.8, 2.6);
      ctx.lineTo(11.8, 3.6);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 0.55;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.moveTo(11, 1.4 + i * 0.9);
        ctx.lineTo(19, -0.6 + i * 2);
        ctx.stroke();
      }
      ctx.restore();
      ctx.globalAlpha = 1;
      ctx.restore();
    }
  }

  const _cb = { x: 0, y: 0 };
  function cubic(x0, y0, x1, y1, x2, y2, x3, y3, t) {
    const mt = 1 - t;
    const a = mt * mt * mt, b = 3 * mt * mt * t, c = 3 * mt * t * t, d = t * t * t;
    _cb.x = a * x0 + b * x1 + c * x2 + d * x3;
    _cb.y = a * y0 + b * y1 + c * y2 + d * y3;
    return _cb;
  }

  /* =======================================================================
   * Group — pride / herd cohesion + seamless collective wrap
   * ===================================================================== */
  class Group {
    constructor(members) {
      this.members = members;
      this.leader = members[0];
      for (let i = 0; i < members.length; i++) members[i].group = this;
    }
    update(dt, env) {
      const m = this.members;
      /* No wrap bookkeeping needed: positions live on the cylinder, and the
         followers steer with wrapDelta(), so a pride can straddle the seam
         (half of it leaving right, half arriving left) and still hold its
         formation perfectly. */
      for (let i = 0; i < m.length; i++) m[i].update(dt, env);
    }
  }

  /* =======================================================================
   * WildlifeManager
   * ===================================================================== */
  class WildlifeManager {
    constructor() {
      this.animals = [];
      this.groups = [];
      this.sorted = [];
      this.behav = {
        speedMul: 1, restBias: 0.5, cohesion: 1, activity: 1, climbBias: 1,
      };
      this.agitation = 0;
      this.showMood = true;
      this.onStage = 0;
      this.speciesCount = { lion: 0, elephant: 0, leopard: 0 };
    }

    /** how many clusters fit on this stage without crowding it */
    castSize(W) { return W < 620 ? 'compact' : W < 920 ? 'mid' : 'full'; }

    /**
     * Cast: up to 11 animals in 6 clusters — two prides, two breeding herds
     * and two solitary leopards, spread around the cylinder. Because the
     * stage is seamless (positions wrap, bodies ghost across the seam) every
     * one of them is on screen in every frame.
     *
     * The cast scales with the stage so the composition never turns into a
     * traffic jam — and so a thunderstorm always has room for a safe
     * lightning column between the animals:
     *
     *   compact (<620px) : pride + herd + 2 leopards       =  7 animals
     *   mid (620-920px)  : 2 prides + herd + 2 leopards    =  9 animals
     *   full (>=920px)   : 2 prides + 2 herds + 2 leopards = 11 animals
     *
     * Every tier keeps at least 2 lions, 2 elephants and 2 leopards.
     */
    populate(env) {
      this.animals.length = 0;
      this.groups.length = 0;
      const W = env.W;
      const cast = (this.cast = this.castSize(W));
      const wantPrideB = cast !== 'compact';
      const full = cast === 'full';

      /* --- pride A: male + lioness + cub ------------------------------ */
      const prideA = [
        new Lion({ role: 'male', x: W * 0.1, z: 0.56, seed: 101 }),
        new Lion({ role: 'female', x: W * 0.16, z: 0.5, seed: 102 }),
        new Lion({ role: 'cub', x: W * 0.07, z: 0.62, seed: 103 }),
      ];
      /* clustered formation (not a long line) so the pride re-enters as a
         unit: the lioness scouts ahead, the cub tucks in behind the male */
      prideA[1].slotX = 70; prideA[1].slotZ = -0.06;
      prideA[2].slotX = -38; prideA[2].slotZ = 0.09;
      this.groups.push(new Group(prideA));

      /* --- pride B: two hunting sisters, half a loop away ------------- */
      const prideB = [
        new Lion({ role: 'female', x: W * 0.62, z: 0.44, seed: 104 }),
        new Lion({ role: 'female', x: W * 0.56, z: 0.5, seed: 105 }),
      ];
      prideB[1].slotX = -64; prideB[1].slotZ = 0.07;
      if (wantPrideB) this.groups.push(new Group(prideB));

      /* --- herd A: matriarch + calf ----------------------------------- */
      const herdA = [
        new Elephant({ role: 'matriarch', x: W * 0.34, z: 0.8, seed: 201 }),
        new Elephant({ role: 'calf', x: W * 0.28, z: 0.72, seed: 202 }),
      ];
      herdA[1].slotX = -58; herdA[1].slotZ = -0.08;      // calf at her flank
      this.groups.push(new Group(herdA));

      /* --- herd B: cow + calf ----------------------------------------- */
      const herdB = [
        new Elephant({ role: 'adult', x: W * 0.86, z: 0.68, seed: 203 }),
        new Elephant({ role: 'calf', x: W * 0.8, z: 0.62, seed: 204 }),
      ];
      herdB[1].slotX = -54; herdB[1].slotZ = 0.07;
      if (full) this.groups.push(new Group(herdB));

      /* --- two solitary leopards (never social, always apart) --------- */
      const leopards = [
        new Leopard({ x: W * 0.46, z: 0.42, seed: 301 }),
        new Leopard({ x: W * 0.96, z: 0.92, seed: 302 }),
      ];

      /* respace each tier evenly around the cylinder */
      if (cast === 'compact') {
        herdA[0].x = W * 0.55; herdA[1].x = W * 0.49;
        leopards[0].x = W * 0.3; leopards[1].x = W * 0.82;
      } else if (cast === 'mid') {
        prideB[0].x = W * 0.52; prideB[1].x = W * 0.46;
        herdA[0].x = W * 0.3; herdA[1].x = W * 0.24;
        leopards[0].x = W * 0.72; leopards[1].x = W * 0.95;
      }

      const all = [prideA];
      if (wantPrideB) all.push(prideB);
      all.push(herdA);
      if (full) all.push(herdB);
      all.push(leopards);
      for (let g = 0; g < all.length; g++) {
        for (let i = 0; i < all[g].length; i++) this.animals.push(all[g][i]);
      }
      this.solo = leopards;
      this.sorted = this.animals.slice();
    }

    /** keep relative placement when the stage (cylinder) changes width */
    rescale(oldW, newW) {
      const k = newW / Math.max(1, oldW);
      for (let i = 0; i < this.animals.length; i++) {
        const a = this.animals[i];
        a.x = wrapX(a.x * k, newW);
        a.groundX = (a.groundX || 0) * k;
        if (a.tree) {
          if (a.tree.occupied === a) a.tree.occupied = null;
          a.tree = null;
        }
        if (a.climb !== undefined) { a.climb = 0; a.climbTarget = 0; a.yLift = 0; a.rot = 0; }
      }
    }

    /* -------------------------------------------------------- behaviour */
    /**
     * Translate "weather + season" into the drives every species reads.
     * Everything is continuous, so a weather cross-fade or a season blend
     * gradually bends behaviour instead of snapping it.
     */
    updateBehaviour(dt, env) {
      const p = env.weather;
      const b = this.behav;
      const season = env.seasonT;                 // 0 dry .. 1 wet
      this.agitation = approach(this.agitation, p.lightning ? 1 : 0, 1.1, dt);
      const cold = p.snow;
      const soak = clamp(p.rain / 2.7, 0, 1);

      /* wet season = lush food, cooler air => animals are notably busier */
      b.speedMul = clamp(
        lerp(0.88, 1.2, season)
        * (1 - soak * 0.22 - cold * 0.34)
        * (1 + this.agitation * 0.3)
        * (1 + Math.abs(p.wind) * 0.05),
        0.3, 2.2);

      /* dry season: long midday rests; storms make everyone restless */
      b.restBias = clamp(
        lerp(0.95, 0.4, season) + soak * 0.3 + cold * 0.45 - this.agitation * 0.55,
        0.05, 1.6);

      /* dry season herds bunch up around the last water; so do cold/wet ones */
      b.cohesion = clamp(
        lerp(0.78, 1.3, 1 - season) + soak * 0.3 + cold * 0.4 + this.agitation * 0.1,
        0.6, 2.2);

      /* trumpets, play, ambush frequency */
      b.activity = clamp(lerp(0.8, 1.35, season) + this.agitation * 0.4 - cold * 0.3, 0.3, 2);

      /* leopards shelter/lounge in trees in dry heat or light rain, but not
         in a thunderstorm (lightning) or a tornado */
      b.climbBias = clamp(
        lerp(1.45, 0.85, season) + soak * 0.3 - this.agitation * 1.1
        - (env.tornado ? env.tornado.strength * 1.4 : 0),
        0, 2);

      env.behav = b;
    }

    update(dt, env) {
      this.updateBehaviour(dt, env);
      for (let i = 0; i < this.groups.length; i++) this.groups[i].update(dt, env);
      for (let i = 0; i < this.solo.length; i++) this.solo[i].update(dt, env);
      /* painter's algorithm: far animals first (11 items — trivial sort) */
      const s = this.sorted;
      for (let i = 1; i < s.length; i++) {
        const a = s[i];
        let j = i - 1;
        while (j >= 0 && s[j].z > a.z) { s[j + 1] = s[j]; j--; }
        s[j + 1] = a;
      }
      /* bookkeeping for the debug overlay */
      let n = 0;
      const sc = this.speciesCount;
      sc.lion = 0; sc.elephant = 0; sc.leopard = 0;
      for (let i = 0; i < this.animals.length; i++) {
        const a = this.animals[i];
        if (a.x > -a.len && a.x < env.W + a.len) { n++; sc[a.species]++; }
      }
      this.onStage = n;
    }

    draw(ctx, env) {
      const s = this.sorted;
      for (let i = 0; i < s.length; i++) {
        const a = s[i];
        a.draw(ctx, env, a.x);
        /* seam ghost: the same animal rendered once more on the other side,
           so walking off the right edge IS walking in from the left */
        const off = a.ghostOffset(env);
        if (off !== 0) a.draw(ctx, env, a.x + off);
      }
    }

    /* ------------------------------------------------------------ moods */
    drawMoods(ctx, env) {
      if (!this.showMood) return;
      const s = this.sorted;
      const size = clamp(13 * env.scale, 8, 17);
      for (let i = 0; i < s.length; i++) {
        const a = s[i];
        if (a.mood === 'walk') continue;
        const bodyH = a.len * (a.species === 'elephant' ? 0.86 : a.species === 'leopard' ? 0.44 : 0.58);
        const y = a.y + a.yLift - bodyH - size * 1.5;
        if (y < 2) continue;
        const bx = a.x + a.facing * a.len * 0.1;
        const off = a.ghostOffset(env);
        drawMoodBubble(ctx, bx, y, size, a.mood, env);
        if (off !== 0) drawMoodBubble(ctx, bx + off, y, size, a.mood, env);
      }
    }
  }

  /** little vector glyph bubbles — readable even at 320px wide */
  function drawMoodBubble(ctx, x, y, s, mood, env) {
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = 0.92;
    /* bubble */
    ctx.fillStyle = 'rgba(16,22,30,0.5)';
    ctx.beginPath();
    ctx.ellipse(0, 0, s * 0.72, s * 0.62, 0, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-s * 0.16, s * 0.5);
    ctx.lineTo(0, s * 0.95);
    ctx.lineTo(s * 0.16, s * 0.5);
    ctx.closePath();
    ctx.fill();
    const k = s * 0.34;
    ctx.lineWidth = Math.max(1, s * 0.1);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#ffffff';
    ctx.fillStyle = '#ffffff';
    switch (mood) {
      case 'rest': {        // "z z"
        ctx.strokeStyle = '#cfe6ff';
        for (let i = 0; i < 2; i++) {
          const o = i * k * 0.8, sc = 1 - i * 0.3;
          ctx.beginPath();
          ctx.moveTo(-k * 0.7 + o, -k * 0.5 * sc - o * 0.4);
          ctx.lineTo(k * 0.1 + o, -k * 0.5 * sc - o * 0.4);
          ctx.lineTo(-k * 0.6 + o, k * 0.45 * sc - o * 0.4);
          ctx.lineTo(k * 0.2 + o, k * 0.45 * sc - o * 0.4);
          ctx.stroke();
        }
        break;
      }
      case 'alert': {       // "!"
        ctx.strokeStyle = '#ffd05e';
        ctx.beginPath();
        ctx.moveTo(0, -k * 0.85);
        ctx.lineTo(0, k * 0.25);
        ctx.stroke();
        ctx.fillStyle = '#ffd05e';
        ctx.beginPath();
        ctx.arc(0, k * 0.7, Math.max(1, s * 0.08), 0, TAU);
        ctx.fill();
        break;
      }
      case 'drink': {       // droplet
        ctx.fillStyle = '#7fd4ff';
        ctx.beginPath();
        ctx.moveTo(0, -k);
        ctx.bezierCurveTo(k * 0.8, -k * 0.1, k * 0.6, k * 0.8, 0, k * 0.8);
        ctx.bezierCurveTo(-k * 0.6, k * 0.8, -k * 0.8, -k * 0.1, 0, -k);
        ctx.fill();
        break;
      }
      case 'trumpet': {     // sound arcs
        ctx.strokeStyle = '#ffe9a8';
        for (let i = 0; i < 3; i++) {
          ctx.beginPath();
          ctx.arc(-k * 0.5, 0, k * (0.4 + i * 0.3), -0.9, 0.9);
          ctx.stroke();
        }
        break;
      }
      case 'stalk': {       // eye
        ctx.strokeStyle = '#b6ff9c';
        ctx.beginPath();
        ctx.ellipse(0, 0, k * 0.9, k * 0.55, 0, 0, TAU);
        ctx.stroke();
        ctx.fillStyle = '#b6ff9c';
        ctx.beginPath();
        ctx.arc(0, 0, k * 0.26, 0, TAU);
        ctx.fill();
        break;
      }
      case 'run': {         // speed lines
        ctx.strokeStyle = '#ffd6a0';
        for (let i = 0; i < 3; i++) {
          const yy = -k * 0.5 + i * k * 0.5;
          ctx.beginPath();
          ctx.moveTo(-k * 0.9, yy);
          ctx.lineTo(k * (0.3 + i * 0.25), yy);
          ctx.stroke();
        }
        break;
      }
      case 'flee': {        // swirl
        ctx.strokeStyle = '#ff9f9f';
        ctx.beginPath();
        for (let i = 0; i <= 18; i++) {
          const t = i / 18;
          const a = t * 6.2 + env.time * 5;
          const r = k * 0.9 * (1 - t * 0.8);
          const px = Math.cos(a) * r, py = Math.sin(a) * r;
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.stroke();
        break;
      }
      case 'climb':
      case 'seek': {        // up chevrons
        ctx.strokeStyle = '#a8e6b0';
        for (let i = 0; i < 2; i++) {
          const yy = k * 0.5 - i * k * 0.7;
          ctx.beginPath();
          ctx.moveTo(-k * 0.6, yy);
          ctx.lineTo(0, yy - k * 0.5);
          ctx.lineTo(k * 0.6, yy);
          ctx.stroke();
        }
        break;
      }
      case 'perch': {       // branch + dot
        ctx.strokeStyle = '#d8c48a';
        ctx.beginPath();
        ctx.moveTo(-k * 0.8, k * 0.4);
        ctx.lineTo(k * 0.8, k * 0.1);
        ctx.stroke();
        ctx.fillStyle = '#ffe9a8';
        ctx.beginPath();
        ctx.arc(0, -k * 0.35, k * 0.34, 0, TAU);
        ctx.fill();
        break;
      }
      case 'play': {        // bouncing arcs
        ctx.strokeStyle = '#ffc7e6';
        ctx.beginPath();
        ctx.arc(0, k * 0.3, k * 0.7, Math.PI, TAU);
        ctx.stroke();
        ctx.fillStyle = '#ffc7e6';
        ctx.beginPath();
        ctx.arc(k * 0.7, k * 0.3, k * 0.2, 0, TAU);
        ctx.fill();
        break;
      }
      default: {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(0, 0, k * 0.3, 0, TAU);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  SAV.Animal = Animal;
  SAV.Lion = Lion;
  SAV.Elephant = Elephant;
  SAV.Leopard = Leopard;
  SAV.Group = Group;
  SAV.WildlifeManager = WildlifeManager;
  SAV.ST = ST;
})(window);
