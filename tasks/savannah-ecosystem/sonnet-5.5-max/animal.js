/* ==========================================================================
 * animal.js  -  Animal base class, Group (herd / pride) and AnimalManager
 *
 * MOVEMENT MODEL
 *   every animal has an unwrapped loop coordinate `s`; its screen x is world.xOf(s) (wrapping at the right
 *   edge => it re-enters from the left, seamlessly because the wrap happens fully off-screen).
 *   Every group owns a virtual "anchor" that walks the loop; members chase their *slot* behind the anchor
 *   (spring-like speed control) => herds / prides stay together without any rigid attachment.
 *
 * BEHAVIOUR MODEL
 *   each animal runs a small finite-state machine (walk / rest / drink / ...) whose transition
 *   probabilities and speeds are scaled by `mods` = f(season blend, weather state):
 *   see computeMods() - this is where "dry season = tight groups, more resting & drinking",
 *   "wet season = faster, spread out, playful" and the per-weather reactions are defined.
 * ========================================================================== */
(function (SV) {
  'use strict';
  const { clamp, lerp, smoothstep, damp, rr, chance, TAU } = SV;

  /* --------------------------------------------------- behaviour multipliers */
  /**
   * Season (t = 0 dry .. 1 wet) and weather (continuous state) -> multipliers used by every state machine.
   *   speed     walking speed          cohesion  group tightness (higher = closer together)
   *   rest      lions: lying down      drink     visits to the waterhole
   *   play      trunk raising / spraying / running bursts      climb  leopard tree-climbing
   *   action    general frequency of idle actions               alert  startle level
   */
  function computeMods(season, env, out) {
    const t = season.t, rain = env.rain, snow = env.snow, storm = env.storm, torn = env.tornado, sun = env.sun;
    out.speed = lerp(0.8, 1.25, t) * (1 - 0.3 * rain) * (1 - 0.45 * snow) * (1 + 0.35 * storm) * (1 + 0.3 * torn);
    out.cohesion = lerp(1.6, 0.7, t) * (1 + 0.45 * rain + 0.8 * snow + 0.35 * storm + 0.3 * torn);
    out.rest = Math.max(0.04, lerp(1.7, 0.65, t) * (0.4 + 0.6 * sun) * (1 - 0.55 * rain - 0.9 * storm - 0.95 * torn));
    out.drink = Math.max(0, lerp(2.4, 0.7, t) * (0.5 + 0.5 * sun) * (1 - 0.6 * rain - 0.9 * storm - torn));
    out.play = Math.max(0.05, lerp(0.6, 1.8, t) * (1 + 0.9 * rain) * (1 - 0.8 * torn - 0.55 * snow - 0.4 * storm));
    out.climb = Math.max(0.1, lerp(0.7, 1.6, t) * (1 + 1.5 * rain + 1.3 * storm) * (1 - 0.8 * torn));
    out.action = Math.max(0.2, lerp(0.85, 1.3, t) * (1 - 0.45 * snow - 0.3 * torn));
    out.alert = clamp(storm + torn, 0, 1);
    out.huddle = clamp(snow * 0.8 + rain * 0.3 + storm * 0.5, 0, 1);
    return out;
  }

  /* ------------------------------------------------------------------ Group */
  class Group {
    constructor(app, species, o) {
      this.app = app; this.species = species; this.members = [];
      this.anchorS = o.anchorS; this.anchorSpeed = 0; this.baseSpeed = o.speed;
      this.baseLane = o.lane; this.laneAmp = o.laneAmp || 0.03; this.lane = o.lane; this.ph = rr(0, TAU);
      this.solo = !!o.solo; this.spread = 1; this.spreadD = 1; this.fear = 0; this.wait = 1;
    }
    update(dt, mods) {
      const w = this.app.world, season = this.app.season;
      this.spread = clamp(1 / mods.cohesion, 0.72, 1.6);        // slot spacing: dry season / bad weather => closer
      this.spreadD = clamp(0.55 + 0.5 / mods.cohesion, 0.7, 1.3);
      let fear = 0, maxLag = 0;
      for (let i = 0; i < this.members.length; i++) {
        const m = this.members[i]; if (m.fear > fear) fear = m.fear;
        if (!this.solo && !m.inTree) { const lag = this.anchorS - m.slot.dx * this.spread - m.s; if (lag > maxLag) maxLag = lag; }
      }
      this.fear = fear;
      // "waiting rule": the herd slows down when a member lags behind (drinking / resting) - tighter in the dry season
      const patience = season.mix(110, 330);
      this.wait = 1 - 0.78 * smoothstep(patience, patience + 240, maxLag);
      const target = this.baseSpeed * mods.speed * this.wait * (1 + 0.9 * fear);
      this.anchorSpeed = damp(this.anchorSpeed, target, 1.4, dt);
      this.anchorS += this.anchorSpeed * dt;
      this.lane = this.baseLane + Math.sin(w.time * 0.045 + this.ph) * this.laneAmp;
    }
  }

  /* ----------------------------------------------------------------- Animal */
  // Horizontal reach of each species in local units (body + tail behind / head, mane, tusks, trunk in front);
  // h = height for hit-tests.  These numbers were MEASURED from the real drawn silhouettes over every pose
  // (see README "safe zone" section) and are what the lightning safe-zone algorithm trusts.
  const EXT = { lion: { back: 124, front: 124, h: 135 }, elephant: { back: 132, front: 252, h: 250 }, leopard: { back: 152, front: 96, h: 105 } };

  class Animal {
    constructor(app, group, o) {
      this.app = app; this.group = group; this.id = o.id; this.species = o.species || new.target.SPECIES; this.name = o.name;
      this.slot = o.slot || { dx: 0, dd: 0 };
      this.s = o.s; this.d = o.d; this.laneTarget = o.d; this.laneOverride = null; this.laneRate = 0.7;
      this.size = o.size || 1; this.baseSpeed = o.speed; this.indiv = rr(0.95, 1.05);
      this.speed = 0; this.x = app.world.xOf(this.s); this.scale = 1; this.sortY = 0;
      this.state = 'walk'; this.stateT = 0; this.stateDur = 0; this.actT = rr(5, 14);
      this.phase = Math.random(); this.stand = 0;
      this.fear = 0; this.startle = 0; this.mood = 'calm'; this.inTree = false; this.perchAmount = 0; this.brake = 1;
      this.pose = {}; this.poseT = {}; this.poseRate = {};
      this.wet = 0; this.dust = 0; this.puffT = 0; this.lastFoot = 0; this.drinkSlot = null;
      this.strideWalk = 40; this.strideRun = 70; this.stride = 40; this.puffSize = 8;
      this.ext = EXT[this.species];
      this.seed = Math.random() * 100;
      this.scale = app.world.scaleAt(this.d) * this.size;
    }

    setState(name, dur) {
      const prev = this.state;
      this.state = name; this.stateT = 0; this.stateDur = dur || 0;
      this.onEnter(name, prev);
    }
    onEnter() { }                                   // hook for subclasses
    think() { }                                     // subclass: state transitions
    stateSpeed() { return 1; }                      // subclass: speed factor of the current state
    customSpeed() { return null; }                  // subclass: absolute speed override (or null)
    updatePose() { }                                // subclass: eased pose parameters

    /** schedule the next idle action; frequency scales with mods.action */
    nextAction(mods, lo, hi) { this.actT = rr(lo, hi) / mods.action; }

    update(dt, mods) {
      const app = this.app, w = app.world, env = app.weather.env, torn = app.weather.tornado;
      this.stateT += dt;
      // ---- fear: tornado proximity (+ thunder startle that decays)
      let fear = 0;
      if (torn.alpha > 0.3) { const dist = Math.abs(torn.x - this.x); fear = clamp(1 - dist / 620, 0, 1) * torn.alpha; }
      this.startle = Math.max(0, this.startle - dt * 0.55);
      this.fear = damp(this.fear, fear, 3, dt);
      this.think(dt, mods);
      // ---- speed: state factor x group steering
      let target = this.baseSpeed * mods.speed * this.stateSpeed(mods) * this.indiv;
      if (this.state === 'walk' || this.state === 'prowl' || this.state === 'alert' || this.state === 'raise' || this.state === 'roar' || this.state === 'graze' || this.state === 'stalk' || this.state === 'run' || this.state === 'watchwalk') {
        if (!this.group.solo) {
          const g = this.group, err = g.anchorS - this.slot.dx * g.spread - this.s;
          target = clamp(g.anchorSpeed * this.stateSpeed(mods) * this.indiv + err * 0.55, 0, this.baseSpeed * mods.speed * 1.9 * (1 + this.fear));
        } else target *= (1 + 0.9 * this.fear);
      }
      const cs = this.customSpeed(mods);                  // behaviours such as "walk to the waterhole" own their speed
      if (cs !== null) target = cs;
      if (this.fear < 0.5) target *= this.brake;          // queue politely behind a slower animal in the same lane
      this.speed = damp(this.speed, target, this.speedRate || 1.6, dt);
      if (this.speed < 0.04 && target < 0.04) this.speed = 0;
      this.s += this.speed * dt;
      if (this.group.solo) this.group.anchorS = this.s;
      this.x = w.xOf(this.s);
      this.updateLane(dt);
      this.scale = w.scaleAt(this.d) * this.size;
      this.sortY = w.groundY(this.d);
      this.updatePose(dt, mods);
      this.easePose(dt);
      this.advanceGait(dt);
      this.updateLook(dt);
      this.updateMood(env);
      if (this.state !== 'rest') this.footFx(dt);
    }

    /** depth lane: follow the group lane (+ slot offset) unless a behaviour overrides it; keep clear of the waterhole */
    updateLane(dt) {
      const app = this.app, w = app.world, pond = app.environment.pond, g = this.group;
      let target = this.laneOverride !== null ? this.laneOverride : g.lane + this.slot.dd * g.spreadD;
      if (this.laneOverride === null) {
        const gh = w.H - w.horizon, front = (pond.y + pond.ry * 1.4 - w.horizon) / gh, back = (pond.y - pond.ry * 1.3 - w.horizon) / gh;
        if (Math.abs(this.x - pond.x) < pond.rx * 1.2 + 60 && target < front + 0.03 && target > back - 0.04) target = front + 0.035;
      }
      this.laneTarget = clamp(target, 0.32, 0.93);
      this.d = damp(this.d, this.laneTarget, this.laneOverride !== null ? this.laneRate * 2.2 : this.laneRate, dt);
    }

    easePose(dt) {
      const P = this.pose, T = this.poseT, R = this.poseRate;
      for (const k in T) { const cur = P[k] === undefined ? T[k] : P[k]; P[k] = damp(cur, T[k], R[k] || 4, dt); }
    }

    currentStride() { return lerp(this.strideWalk, this.strideRun, smoothstep(this.baseSpeed * 0.9, this.baseSpeed * 2.1, this.speed)); }
    advanceGait(dt) {
      const stride = this.currentStride(), v = this.speed / this.scale;
      this.phase += 0.6 * v / stride * dt;
      this.phase -= Math.floor(this.phase);
      this.stand = 1 - smoothstep(1.2, 8, this.speed);
      this.stride = stride;
    }

    /** wetness / dust tint used by the renderers (smoothed so rain gradually soaks the fur) */
    updateLook(dt) {
      const env = this.app.weather.env;
      this.wet = damp(this.wet, clamp(env.rain * 1.1 + env.wetness * 0.35, 0, 1), 0.35, dt);
      this.dust = damp(this.dust, (1 - env.wetness) * (1 - this.app.season.t) * env.sun, 0.2, dt);
    }

    /** foot-fall dust / splash / snow puffs (pooled particles) */
    footFx(dt) {
      if (this.speed < 6) { this.lastFoot = Math.floor(this.phase * 2); return; }
      const f = Math.floor(this.phase * 2);
      if (f === this.lastFoot) return;
      this.lastFoot = f;
      const app = this.app, env = app.weather.env, P = app.particles, w = app.world;
      const x = this.x + w.shiftAt(this.d) + rr(-0.35, 0.35) * this.ext.front * this.scale * 0.4, y = w.groundY(this.d) - 1, sz = this.puffSize * this.scale;
      if (env.wetness > 0.4 || env.rain > 0.3) {
        for (let i = 0; i < 2; i++) P.drop(x + rr(-6, 6), y - 1, rr(-26, 26), -rr(50, 120), y, rr(1.4, 2.2));
        if (Math.random() < 0.6) P.ripple(x, y, sz * 0.9, 5, 0.6);
      } else if (env.snowCover > 0.25) P.puff(x, y - sz * 0.3, sz * 0.7, sz * 0.5, 0.4, rr(0.7, 1.2), 1, rr(-4, 12), -rr(6, 14), 0);
      else {
        const dry = 1 - app.season.t;
        P.puff(x, y - sz * 0.2, sz * 0.75, sz * 0.9, lerp(0.3, 0.55, dry) * (1 - env.wetness), rr(0.8, 1.5), dry > 0.5 ? 0 : 3, rr(-6, 14), -rr(5, 13), 0);
      }
    }

    updateMood(env) {
      let m = 'calm';
      if (this.fear > 0.3 || this.startle > 0.45) m = 'alert';
      else if (this.state === 'rest') m = 'sleep';
      else if (this.state === 'drink') m = 'drink';
      else if (this.state === 'perch' || this.state === 'watch') m = 'watch';
      else if (env.snow > 0.3 && env.snowy > 0.3) m = 'cold';
      else if ((this.state === 'raise' || this.state === 'roar' || this.state === 'spray' || this.state === 'run') && this.app.season.t > 0.4) m = 'happy';
      else if (this.state === 'alert') m = 'alert';
      else if (env.rain > 0.25 && this.app.season.t > 0.5 && this.species !== 'leopard') m = 'happy';
      this.mood = m;
    }

    /** x-interval (screen) this animal occupies now + what it may reach within `lookahead` seconds (lightning safety) */
    extents(lookahead, out) {
      const w = this.app.world, e = this.ext, sc = this.scale, x = this.x + w.shiftAt(this.d);
      let lo = x - e.back * sc, hi = x + e.front * sc;
      const dx = this.speed * lookahead * 1.15;
      hi += dx;
      out.lo = lo; out.hi = hi;
      return out;
    }

    contains(px, py) {
      const w = this.app.world, e = this.ext, sc = this.scale, x = this.x + w.shiftAt(this.d), y = w.groundY(this.d);
      return px > x - e.back * sc * 0.8 && px < x + e.front * sc * 0.8 && py > y - e.h * sc && py < y + 6;
    }

    iconAnchor(out) {
      const w = this.app.world;
      out.x = this.x + w.shiftAt(this.d) + this.ext.front * this.scale * 0.25;
      out.y = w.groundY(this.d) - this.ext.h * this.scale - 6;
      return out;
    }

    /** common draw wrapper: shadow, then species specific `render` in local units */
    draw(ctx, app) {
      const w = app.world, env = app.weather.env, sc = this.scale, x = this.x + w.shiftAt(this.d), y = w.groundY(this.d);
      if (x < -this.ext.front * sc - 40 || x > w.W + this.ext.back * sc + 40) return;
      this.drawShadow(ctx, x, y, sc, env);
      ctx.save();
      ctx.translate(x, y); ctx.scale(sc, sc);
      this.render(ctx, app);
      ctx.restore();
    }
    drawShadow(ctx, x, y, sc, env) {
      const k = 0.16 + 0.12 * env.sun, wd = this.shadowW * sc, hh = wd * 0.1;
      ctx.save(); ctx.translate(x, y); SV.groundShadow(ctx, -wd * 0.12, wd, hh, k * (1 - this.perchAmount)); ctx.restore();
    }
    render() { }
  }

  /* ---------------------------------------------------------- AnimalManager */
  class AnimalManager {
    constructor(app) {
      this.app = app; this.animals = []; this.groups = [];
      this.mods = { speed: 1, cohesion: 1, rest: 1, drink: 1, play: 1, climb: 1, action: 1, alert: 0, huddle: 0 };
      this.slots = [];
      this.selected = null; this.selectedT = 0;
      this.tmp = { lo: 0, hi: 0 };
      this.build();
    }

    build() {
      const app = this.app, w = app.world, m = w.margin;
      const X = (frac) => frac * w.W + m;        // screen fraction -> loop coordinate
      let id = 0;
      const mk = (cls, group, o) => { o.id = id++; const a = new cls(app, group, o); group.members.push(a); this.animals.push(a); return a; };
      // ---- elephant herd (slow, tight family unit with a calf)
      // species live in separate depth bands (elephants far, lions middle, leopards near) so groups rarely overlap
      const eg = new Group(app, 'elephant', { anchorS: X(0.66), speed: 25, lane: 0.55, laneAmp: 0.02 });
      mk(SV.Elephant, eg, { name: 'Matriarch', s: eg.anchorS, d: 0.53, size: 1.0, speed: 25, slot: { dx: 0, dd: -0.02 } });
      mk(SV.Elephant, eg, { name: 'Elephant', s: eg.anchorS - 195, d: 0.57, size: 0.93, speed: 25, slot: { dx: 195, dd: 0.015 } });
      mk(SV.Elephant, eg, { name: 'Calf', s: eg.anchorS - 112, d: 0.58, size: 0.54, speed: 25, slot: { dx: 112, dd: 0.035 }, calf: true });
      // ---- lion pride (male + two lionesses)
      const lg = new Group(app, 'lion', { anchorS: X(0.3), speed: 34, lane: 0.68, laneAmp: 0.02 });
      mk(SV.Lion, lg, { name: 'Lion', s: lg.anchorS, d: 0.68, size: 1.18, speed: 34, slot: { dx: 0, dd: 0 }, male: true });
      mk(SV.Lion, lg, { name: 'Lioness', s: lg.anchorS - 118, d: 0.71, size: 1.08, speed: 34, slot: { dx: 118, dd: 0.03 } });
      mk(SV.Lion, lg, { name: 'Lioness', s: lg.anchorS - 220, d: 0.65, size: 1.05, speed: 34, slot: { dx: 220, dd: -0.03 } });
      // ---- leopards: solitary, fast, stealthy
      const la = new Group(app, 'leopard', { anchorS: X(0.07), speed: 70, lane: 0.83, laneAmp: 0.02, solo: true });
      const lb = new Group(app, 'leopard', { anchorS: X(0.78), speed: 64, lane: 0.79, laneAmp: 0.02, solo: true });
      mk(SV.Leopard, la, { name: 'Leopard', s: la.anchorS, d: 0.83, size: 1.12, speed: 70 });
      mk(SV.Leopard, lb, { name: 'Leopard', s: lb.anchorS, d: 0.79, size: 1.1, speed: 64 });
      this.groups.push(eg, lg, la, lb);
      // waterhole slots on the near bank: tier 0 = elephants, tier 1 = lions (a bit closer to the camera)
      this.slots = [{ u: -0.85, tier: 0, occ: null }, { u: 0.0, tier: 0, occ: null }, { u: 0.85, tier: 0, occ: null }, { u: -0.45, tier: 1, occ: null }, { u: 0.55, tier: 1, occ: null }];
    }

    /** free waterhole slot of `tier` that is still ahead of x (animals only walk right) */
    claimSlot(animal, tier, minAhead, maxAhead) {
      const pond = this.app.environment.pond;
      let best = null, bestD = 1e9;
      for (const sl of this.slots) {
        if (sl.tier !== tier || sl.occ) continue;
        const sx = pond.x + sl.u * pond.rx, ahead = sx - animal.x;
        if (ahead >= minAhead && ahead <= maxAhead && ahead < bestD) { best = sl; bestD = ahead; }
      }
      if (best) { best.occ = animal; animal.drinkSlot = best; }
      return best;
    }
    freeSlot(animal) { if (animal.drinkSlot) { animal.drinkSlot.occ = null; animal.drinkSlot = null; } }
    /** depth lane + screen x of a slot */
    slotPos(slot, out) {
      const w = this.app.world, pond = this.app.environment.pond, gh = w.H - w.horizon;
      out.x = pond.x + slot.u * pond.rx;
      out.d = (pond.y + pond.ry * 1.22 + 3 - w.horizon) / gh + slot.tier * 0.062 + (slot.u > 0 ? 0.012 : slot.u < 0 ? -0.006 : 0);
      return out;
    }

    /** rescale loop coordinates after a resize so everybody keeps their relative position */
    relayout(oldLoop, newLoop) {
      const k = newLoop / oldLoop;
      for (const g of this.groups) g.anchorS *= k;
      for (const a of this.animals) { a.s *= k; a.x = this.app.world.xOf(a.s); }
    }

    onThunder(strength) {
      for (const a of this.animals) { a.startle = Math.min(1, a.startle + strength * rr(0.7, 1)); a.onThunder && a.onThunder(strength); }
    }

    update(dt) {
      const app = this.app, mods = computeMods(app.season, app.weather.env, this.mods);
      for (let i = 0; i < this.groups.length; i++) this.groups[i].update(dt, mods);
      this.computeBrakes();
      for (let i = 0; i < this.animals.length; i++) this.animals[i].update(dt, mods);
      this.separate(dt);
      if (this.selectedT > 0) { this.selectedT -= dt; if (this.selectedT <= 0) this.selected = null; }
    }

    /**
     * Anti-collision, part 1 (speed): an animal that is closing in on a slower one directly ahead of it, in nearly
     * the same depth lane, brakes (brake 1 -> 0 inside `gap`), so herds / prides queue instead of walking through
     * each other (e.g. a lioness catching up with a resting pride mate).
     */
    computeBrakes() {
      const A = this.animals;
      for (let i = 0; i < A.length; i++) A[i].brake = 1;
      for (let i = 0; i < A.length; i++) {
        const a = A[i]; if (a.inTree) continue;
        for (let j = i + 1; j < A.length; j++) {
          const b = A[j]; if (b.inTree || Math.abs(a.d - b.d) > 0.075) continue;
          const back = a.x <= b.x ? a : b, front = back === a ? b : a, dx = front.x - back.x;
          const gap = (back.ext.front + front.ext.back) * 0.25 * (back.scale + front.scale) * 0.5;
          if (dx < gap) back.brake = Math.min(back.brake, clamp((dx - gap * 0.45) / (gap * 0.55), 0, 1));
        }
      }
    }

    /** Anti-collision, part 2 (depth): animals overlapping in x are nudged into different lanes (so the braked one can pass). */
    separate(dt) {
      const A = this.animals;
      for (let i = 0; i < A.length; i++) {
        const a = A[i]; if (a.inTree || a.laneOverride !== null) continue;
        for (let j = i + 1; j < A.length; j++) {
          const b = A[j]; if (b.inTree || b.laneOverride !== null) continue;
          const dx = Math.abs(a.x - b.x), reach = (a.ext.front + a.ext.back + b.ext.front + b.ext.back) * 0.5 * 0.3 * (a.scale + b.scale) * 0.5, dd = a.d - b.d;
          if (dx < reach && Math.abs(dd) < 0.08) {
            const push = (0.08 - Math.abs(dd)) * Math.min(1, dt * 2.2), sgn = dd >= 0 ? 1 : -1;
            a.d = clamp(a.d + sgn * push * 0.5, 0.34, 0.92); b.d = clamp(b.d - sgn * push * 0.5, 0.34, 0.92);
          }
        }
      }
    }

    collect(list) {
      for (let i = 0; i < this.animals.length; i++) { const a = this.animals[i]; if (!a.inTree) list.push(a); }
    }

    pick(px, py) {
      let best = null, bd = 1e9;
      for (const a of this.animals) {
        const pos = a.iconAnchor({ x: 0, y: 0 });
        if (a.contains(px, py) || a.inTree && Math.hypot(px - pos.x, py - pos.y - 30) < 60) { const d = Math.abs(a.x - px); if (d < bd) { bd = d; best = a; } }
      }
      return best;
    }

    /** mood bubbles above the heads (+ details for a tapped animal) */
    drawOverlays(ctx) {
      const app = this.app, w = app.world, pos = { x: 0, y: 0 }, big = Math.max(1, w.boost);
      for (let i = 0; i < this.animals.length; i++) {
        const a = this.animals[i], sel = a === this.selected;
        if (a.mood === 'calm' && !sel) continue;
        a.iconAnchor(pos);
        if (pos.x < -20 || pos.x > w.W + 20) continue;
        drawMoodIcon(ctx, a.mood === 'calm' ? 'calm' : a.mood, pos.x, pos.y, clamp(5 / w.u, 9, 17), w.time + a.seed);   // keeps ~5 px radius in tiny embeds
        if (sel) {
          const txt = a.name + ' · ' + a.state + ' · ' + a.mood;
          ctx.font = '600 ' + (11 * big) + 'px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          const tw = ctx.measureText(txt).width + 14 * big, th = 18 * big, tx = clamp(pos.x, tw / 2 + 4, w.W - tw / 2 - 4), ty = pos.y - 24 * big;
          ctx.fillStyle = 'rgba(20,18,16,0.78)'; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(tx - tw / 2, ty - th / 2, tw, th, 6) : ctx.rect(tx - tw / 2, ty - th / 2, tw, th); ctx.fill();
          ctx.fillStyle = '#fff'; ctx.fillText(txt, tx, ty + 0.5);
        }
      }
    }
  }

  /* ----------------------------------------------------------- mood icons */
  function drawMoodIcon(ctx, kind, x, y, r, t) {
    ctx.save(); ctx.translate(x, y + Math.sin(t * 3) * 1.2);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.fillStyle = 'rgba(255,255,255,0.88)'; ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(40,36,32,0.55)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-r * 0.25, r * 0.85); ctx.lineTo(0, r * 1.45); ctx.lineTo(r * 0.3, r * 0.82); ctx.closePath(); ctx.fillStyle = 'rgba(255,255,255,0.88)'; ctx.fill();
    switch (kind) {
      case 'sleep': {                                   // Z z z
        ctx.fillStyle = '#4a5a9a'; ctx.beginPath();
        ctx.moveTo(-r * 0.5, -r * 0.4); ctx.lineTo(r * 0.1, -r * 0.4); ctx.lineTo(-r * 0.5, r * 0.15); ctx.lineTo(r * 0.1, r * 0.15);
        ctx.moveTo(r * 0.15, -r * 0.05); ctx.lineTo(r * 0.55, -r * 0.05); ctx.lineTo(r * 0.15, r * 0.4); ctx.lineTo(r * 0.55, r * 0.4);
        ctx.strokeStyle = '#4a5a9a'; ctx.lineWidth = r * 0.2; ctx.stroke(); break;
      }
      case 'drink': {
        ctx.fillStyle = '#2f8fe0'; ctx.beginPath(); ctx.moveTo(0, -r * 0.62); ctx.bezierCurveTo(r * 0.55, r * 0.05, r * 0.5, r * 0.55, 0, r * 0.55); ctx.bezierCurveTo(-r * 0.5, r * 0.55, -r * 0.55, r * 0.05, 0, -r * 0.62); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.beginPath(); ctx.arc(-r * 0.15, r * 0.15, r * 0.13, 0, TAU); ctx.fill(); break;
      }
      case 'alert': {
        ctx.fillStyle = '#e8412b'; ctx.fillRect(-r * 0.12, -r * 0.62, r * 0.24, r * 0.78); ctx.beginPath(); ctx.arc(0, r * 0.45, r * 0.15, 0, TAU); ctx.fill(); break;
      }
      case 'happy': {
        ctx.fillStyle = '#e8508a'; ctx.beginPath(); ctx.moveTo(0, r * 0.55); ctx.bezierCurveTo(-r * 0.95, -r * 0.05, -r * 0.45, -r * 0.7, 0, -r * 0.25); ctx.bezierCurveTo(r * 0.45, -r * 0.7, r * 0.95, -r * 0.05, 0, r * 0.55); ctx.fill(); break;
      }
      case 'cold': {
        ctx.strokeStyle = '#4aa3e8'; ctx.lineWidth = r * 0.14; ctx.beginPath();
        for (let i = 0; i < 3; i++) { const a = i * Math.PI / 3; ctx.moveTo(Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.62); ctx.lineTo(-Math.cos(a) * r * 0.62, -Math.sin(a) * r * 0.62); }
        ctx.stroke(); break;
      }
      case 'watch': {                                   // eye
        ctx.fillStyle = '#fff'; ctx.strokeStyle = '#3a3a3a'; ctx.lineWidth = r * 0.12; ctx.beginPath(); ctx.moveTo(-r * 0.7, 0); ctx.quadraticCurveTo(0, -r * 0.75, r * 0.7, 0); ctx.quadraticCurveTo(0, r * 0.75, -r * 0.7, 0); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#d19a1c'; ctx.beginPath(); ctx.arc(0, 0, r * 0.32, 0, TAU); ctx.fill(); ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(0, 0, r * 0.15, 0, TAU); ctx.fill(); break;
      }
      default: break;
    }
    ctx.restore();
  }

  SV.computeMods = computeMods; SV.Group = Group; SV.Animal = Animal; SV.AnimalManager = AnimalManager;
})(window.SV = window.SV || {});
