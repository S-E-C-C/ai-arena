/* ==========================================================================
 * leopard.js  -  Leopard (solitary): fast, low and stealthy; sometimes climbs an acacia and rests on a branch.
 *
 * States:  stalk (low, fast walk) | run (burst) | watch (freezes and scans) |
 *          approachTree -> tree  (leap, climb, top, perch, back, descend, drop)
 * The tree sequence is a small timeline; the sprite is drawn through a pivot transform
 *          translate(P) . rotate(theta) . scale . translate(-pivot)
 * so the same artwork can walk, hang vertically on the trunk (theta = -90deg) and lie on the branch (theta = 0).
 * Season:  wet = more bursts, more climbing, shorter naps;  dry = calmer.  Rain / thunderstorm: shelters in trees longer.
 * ========================================================================== */
(function (SV) {
  'use strict';
  const { clamp, lerp, smoothstep, damp, rr, chance, TAU, limb, ik2, stepFoot, tone, hex, mulberry32 } = SV;

  const COAT = hex('#dcab4c'), COAT_D = hex('#bf8a30'), BELLY = hex('#f0dfb4'), SPOT = hex('#2a1a10');
  const KNEE_FWD = -1, HALF_PI = Math.PI / 2;
  const ik = { kx: 0, ky: 0, fx: 0, fy: 0 }, sf = { x: 0, y: 0 }, tmpc = [0, 0, 0];
  const ease = (u) => u * u * (3 - 2 * u);

  // rosette positions in the torso's local space (deterministic)
  const ROSETTES = (() => {
    const r = mulberry32(31), out = [];
    for (let i = 0; i < 11; i++) for (let j = 0; j < 4; j++) {
      const x = -72 + i * 12.4 + (j % 2) * 6 + (r() - 0.5) * 4, y = -73 + j * 9.4 + (r() - 0.5) * 3;
      out.push([x, y, 3.8 + r() * 1.6, 2.8 + r() * 1.3, (r() - 0.5) * 0.7]);
    }
    return out;
  })();
  const DOTS = (() => { const r = mulberry32(77), out = []; for (let i = 0; i < 26; i++) out.push([r(), r(), 0.8 + r() * 0.8]); return out; })();

  class Leopard extends SV.Animal {
    constructor(app, group, o) {
      super(app, group, o);
      this.shadowW = 80; this.puffSize = 6; this.strideWalk = 50; this.strideRun = 96;
      this.pose = { lie: 0, crouch: 0.5, headUp: -0.5, climb: 0 };
      this.poseT = { lie: 0, crouch: 0.5, headUp: -0.5, climb: 0 };
      this.poseRate = { lie: 3, crouch: 3, headUp: 3, climb: 6 };
      this.legs = [{}, {}, {}, {}];
      this.css = { coat: '', dark: '', belly: '', spot: '#2a1a10', far: '' };
      this.tailPh = rr(0, TAU); this.blink = 0; this.blinkT = rr(2, 6);
      this.speedRate = 2.2;
      // tree sequence
      this.tree = null; this.seq = ''; this.seqT = 0; this.pv = { x: 0, y: 0 }; this.rot = 0; this.treeSc = 1; this.pivLocalY = -52;
      this.seqFrom = { x: 0, y: 0 }; this.landX = 0; this.perchDur = 5; this.gallop = 0;
    }

    /* --------------------------------------------------------- behaviour */
    stateSpeed() {
      switch (this.state) {
        case 'run': return 1.75;
        case 'watch': return 0;
        case 'tree': return 0;
        default: return 1;
      }
    }
    customSpeed(mods) {
      if (this.state === 'tree') return 0;
      if (this.state !== 'approachTree' || !this.tree) return null;
      // proportional approach: gain 0.55 < speedRate/4 keeps the speed loop over-damped => no overshoot
      const ahead = this.approachX() - this.x;
      return ahead > 0 ? clamp(ahead * 0.55, 0, this.baseSpeed * mods.speed * 1.1) : 0;
    }
    approachX() { return this.tree.x - 82 * this.app.world.scaleAt(this.tree.d) * this.size; }

    onEnter(name) {
      const P = this.poseT;
      switch (name) {
        case 'stalk': P.crouch = 0.55; P.headUp = -0.55; P.lie = 0; P.climb = 0; break;
        case 'run': P.crouch = 0; P.headUp = -0.15; P.lie = 0; P.climb = 0; break;
        case 'watch': P.crouch = 1; P.headUp = 0.25; P.lie = 0; P.climb = 0; break;
        case 'approachTree': P.crouch = 0.3; P.headUp = 0.1; P.lie = 0; P.climb = 0; break;
        default: break;
      }
    }

    onThunder(strength) { if (this.state === 'stalk' && chance(0.3 * strength)) this.setState('run', rr(1.6, 2.6)); }

    think(dt, mods) {
      const app = this.app;
      switch (this.state) {
        case 'stalk': {
          this.actT -= dt;
          if (this.actT <= 0 && this.fear < 0.3) this.chooseAction(mods);
          if (this.fear > 0.35) this.setState('run', 2.5);
          break;
        }
        case 'run': {
          if (this.stateT > this.stateDur && this.fear < 0.2) { this.setState('stalk'); this.nextAction(mods, 7, 14); }
          break;
        }
        case 'watch': {
          if (this.stateT > this.stateDur || this.fear > 0.3) { this.setState('stalk'); this.nextAction(mods, 7, 14); }
          break;
        }
        case 'approachTree': {
          const t = this.tree;
          if (!t || t.occupant || this.fear > 0.6) { this.laneOverride = null; this.tree = null; this.setState('stalk'); this.nextAction(mods, 6, 10); break; }
          this.laneOverride = t.d;
          const dx = this.approachX() - this.x;
          if (dx < -40) { this.laneOverride = null; this.tree = null; this.setState('stalk'); this.nextAction(mods, 6, 10); }      // overshot: give up
          else if (Math.abs(dx) < 12 && Math.abs(this.d - t.d) < 0.012 && this.speed < 16) this.beginTree();
          else if (this.stateT > 14) { this.laneOverride = null; this.tree = null; this.setState('stalk'); this.nextAction(mods, 6, 10); }
          break;
        }
        case 'tree': this.updateTreeSeq(dt, mods); break;
        default: this.setState('stalk');
      }
    }

    chooseAction(mods) {
      const app = this.app, trees = app.environment.trees;
      let tree = null, best = 1e9;
      for (const t of trees) {
        if (!t.climbable || t.occupant) continue;
        const ahead = t.x - 90 * app.world.scaleAt(t.d) - this.x;
        if (ahead > 40 && ahead < 520 && ahead < best) { best = ahead; tree = t; }
      }
      const wClimb = tree ? 1.7 * mods.climb : 0, wRun = 0.8 * mods.play, wWatch = 0.55 + 0.4 * mods.alert;
      const tot = wClimb + wRun + wWatch;
      let r = Math.random() * tot;
      if ((r -= wClimb) < 0 && tree) { this.tree = tree; this.setState('approachTree'); return; }
      if ((r -= wRun) < 0) { this.setState('run', rr(2, 3.6)); return; }
      this.setState('watch', rr(1.6, 2.8));
    }

    /* ---------------------------------------------------- tree sequence */
    beginTree() {
      const app = this.app, w = app.world, T = this.tree;
      T.occupant = this; this.inTree = true; this.speed = 0;
      this.setState('tree');
      this.seq = 'leap'; this.seqT = 0;
      this.treeSc = w.scaleAt(T.d) * this.size;
      const sc = this.treeSc;
      this.seqFrom.x = this.x + w.shiftAt(T.d); this.seqFrom.y = w.groundY(T.d) - 52 * sc;
      // longer stay in bad weather (shelter), shorter in the dry season
      const env = app.weather.env;
      this.perchDur = rr(4.5, 7.5) * (1 + 0.8 * (env.rain + env.storm)) * app.season.mix(1.0, 0.8);
      this.pv.x = this.seqFrom.x; this.pv.y = this.seqFrom.y; this.rot = 0; this.pivLocalY = -52;
    }

    updateTreeSeq(dt, mods) {
      const app = this.app, w = app.world, T = this.tree, ts = T.s, gy = T.baseY;
      const sc = this.treeSc = w.scaleAt(T.d) * this.size;          // re-read every frame: survives a window resize
      this.seqT += dt;
      const h0 = 84 * sc, hTop = 116 * ts, trunkPivotX = (h) => T.trunkX(h / ts) + w.shiftAt(T.d) - 4 * sc;
      const perch = T.perch(); const perchX = perch.x + w.shiftAt(T.d) - 6 * sc;
      const P = this.pv, P_ = this.poseT, pose = this.pose;
      this.perchAmount = 0;
      switch (this.seq) {
        case 'leap': {
          const u = clamp(this.seqT / 0.6, 0, 1), e = ease(u);
          this.rot = lerp(0, -HALF_PI, e);
          P.x = lerp(this.seqFrom.x, trunkPivotX(h0), e);
          P.y = lerp(this.seqFrom.y, gy - h0, e) - Math.sin(u * Math.PI) * 14 * sc;
          P_.crouch = 0; P_.climb = e; pose.climb = e;
          if (u >= 1) { this.seq = 'climb'; this.seqT = 0; this.climbDur = Math.max(2.2, (hTop - h0) / (46 * sc)); }
          break;
        }
        case 'climb': {
          const u = clamp(this.seqT / this.climbDur, 0, 1), h = lerp(h0, hTop, ease(u));
          P.x = trunkPivotX(h); P.y = gy - h; this.rot = -HALF_PI; this.phase += dt * 0.95;
          pose.climb = 1; P_.climb = 1;
          if (u >= 1) { this.seq = 'top'; this.seqT = 0; this.topFrom = { x: P.x, y: P.y }; }
          break;
        }
        case 'top': case 'back': {
          const u = clamp(this.seqT / 0.95, 0, 1), e = ease(this.seq === 'top' ? u : 1 - u);
          this.rot = lerp(-HALF_PI, 0, e);
          const lie = e; pose.lie = lie; P_.lie = lie; pose.climb = 1 - e; P_.climb = 1 - e;
          this.pivLocalY = -52 + 28 * lie;
          const tx = this.topFrom.x, ty = this.topFrom.y, px = perchX, py = perch.y + this.pivLocalY * sc;
          P.x = lerp(tx, px, e); P.y = lerp(ty, py, e) - Math.sin(e * Math.PI) * 6 * sc;
          this.perchAmount = e;
          if (u >= 1) { if (this.seq === 'top') { this.seq = 'perch'; this.seqT = 0; } else { this.seq = 'descend'; this.seqT = 0; this.rot = -HALF_PI; } }
          break;
        }
        case 'perch': {
          this.rot = 0; pose.lie = 1; P_.lie = 1; pose.climb = 0; this.pivLocalY = -24;
          P.x = perchX; P.y = perch.y + this.pivLocalY * sc; this.perchAmount = 1;
          P_.headUp = 0.4 + Math.sin(this.seqT * 0.6) * 0.25;
          if (this.seqT > this.perchDur && this.fear < 0.9) { this.seq = 'back'; this.seqT = 0; }
          break;
        }
        case 'descend': {
          const dur = Math.max(2.4, (hTop - h0) / (38 * sc)), u = clamp(this.seqT / dur, 0, 1), h = lerp(hTop, h0, ease(u));
          P.x = trunkPivotX(h); P.y = gy - h; this.rot = -HALF_PI; this.phase -= dt * 0.8;
          pose.climb = 1; P_.climb = 1; pose.lie = 0; P_.lie = 0; this.pivLocalY = -52;
          if (u >= 1) { this.seq = 'drop'; this.seqT = 0; this.seqFrom.x = P.x; this.seqFrom.y = P.y; this.landX = P.x - 92 * sc; }
          break;
        }
        case 'drop': {
          const u = clamp(this.seqT / 0.55, 0, 1), e = ease(u);
          this.rot = lerp(-HALF_PI, 0, e);
          P.x = lerp(this.seqFrom.x, this.landX, e); P.y = lerp(this.seqFrom.y, gy - 52 * sc, e) - Math.sin(u * Math.PI) * 10 * sc;
          P_.climb = 1 - e; pose.climb = 1 - e;
          if (u >= 1) this.endTree(mods);
          break;
        }
        default: this.endTree(mods);
      }
    }

    endTree(mods) {
      const w = this.app.world, T = this.tree;
      if (T) { T.occupant = null; this.d = T.d; this.sortY = T.baseY + 1; }
      this.s += (this.landX - w.shiftAt(this.d)) - this.x;      // continue walking from where we landed
      this.x = w.xOf(this.s);
      this.group.anchorS = this.s;
      this.inTree = false; this.perchAmount = 0; this.tree = null; this.laneOverride = null; this.seq = '';
      this.pose.lie = 0; this.pose.climb = 0; this.poseT.lie = 0; this.poseT.climb = 0; this.pivLocalY = -52; this.rot = 0;
      this.setState('run', 1.8);
      this.nextAction(mods, 10, 18);
    }

    updatePose(dt) {
      this.blinkT -= dt; if (this.blinkT < 0) { this.blinkT = rr(2.5, 6); this.blink = 0.14; }
      if (this.blink > 0) this.blink -= dt;
      this.gallop = damp(this.gallop, this.state === 'run' ? 1 : 0, 3, dt);
      if (this.state === 'stalk') this.poseT.headUp = -0.55 + this.startle * 0.7;
    }

    updateLook(dt) {
      super.updateLook(dt);
      const c = this.css, wet = this.wet, dust = this.dust;
      c.coat = tone(COAT, 1, wet, dust, tmpc); c.dark = tone(COAT_D, 1, wet, dust, tmpc); c.belly = tone(BELLY, 1, wet * 0.8, dust, tmpc); c.far = tone(COAT_D, 0.9, wet, dust, tmpc);
    }

    /* --------------------------------------------------------- extents */
    extents(lookahead, out) {
      if (this.inTree && this.tree) {
        // the whole tree is off-limits while a leopard is in it, united with the leopard's own reach around its
        // current pivot (during the leap / drop phases it and its tail are drawn left of the trunk)
        const T = this.tree, x = T.x + this.app.world.shiftAt(T.d), r = 125 * T.s, sc = this.treeSc, px = this.pv.x;
        out.lo = Math.min(x - r, px - 160 * sc); out.hi = Math.max(x + r, px + 110 * sc); return out;
      }
      return super.extents(lookahead, out);
    }
    contains(px, py) {
      if (this.inTree) return Math.hypot(px - this.pv.x, py - this.pv.y) < 70 * this.treeSc;
      return super.contains(px, py);
    }
    iconAnchor(out) {
      const w = this.app.world;
      if (this.inTree) { out.x = this.pv.x + 20 * this.treeSc; out.y = this.pv.y - 60 * this.treeSc - 8; return out; }
      out.x = this.x + w.shiftAt(this.d) + 72 * this.scale;
      out.y = w.groundY(this.d) - (100 - this.pose.crouch * 22) * this.scale - 10;
      return out;
    }

    /* ----------------------------------------------------------- drawing */
    draw(ctx, app) {
      if (!this.inTree) return super.draw(ctx, app);
      const sc = this.treeSc;
      ctx.save();
      ctx.translate(this.pv.x, this.pv.y); ctx.rotate(this.rot); ctx.scale(sc, sc); ctx.translate(0, -this.pivLocalY);
      this.render(ctx, app);
      ctx.restore();
    }

    computeLegs() {
      const P = this.pose, lie = clamp(P.lie, 0, 1), climb = clamp(P.climb, 0, 1), drop = lie * 28 + P.crouch * 12 * (1 - climb);
      const st = this.stand * (1 - climb), ph = this.phase, g = this.gallop;
      const lift = 7 + 8 * smoothstep(50, 120, this.speed) + climb * 5, stride = climb > 0.5 ? 34 : this.stride;
      const offs0 = [0.5, 0.75, 0.0, 0.25], offs1 = [0.1, 0.62, 0.0, 0.52];       // walk vs rotary gallop
      for (let i = 0; i < 4; i++) {
        const L = this.legs[i], front = (i & 1) === 1, far = i < 2;
        const hx = (front ? 40 : -48) + (far ? 3 : 0), hy = (front ? -48 : -52) + drop;
        stepFoot(ph + lerp(offs0[i], offs1[i], g), stride, lift, sf);
        const neutral = front ? 5 : -2;
        let fx = hx + sf.x * (1 - st) + neutral * st, fy = sf.y * (1 - st) - 38 * climb;
        ik2(hx, hy, fx, fy, front ? 27 : 31, front ? 28 : 31, KNEE_FWD, ik);
        let kx = ik.kx, ky = ik.ky; fx = ik.fx; fy = ik.fy;
        if (lie > 0.005) {
          const lkx = front ? hx - 4 : hx + 20, lky = front ? -6 : -11, lfx = front ? hx + 30 : hx + 34, lfy = front ? -3 : -2;
          kx = lerp(kx, lkx, lie); ky = lerp(ky, lky, lie); fx = lerp(fx, lfx, lie); fy = lerp(fy, lfy, lie);
        }
        L.hx = hx; L.hy = hy; L.kx = kx; L.ky = ky; L.fx = fx; L.fy = fy; L.front = front;
      }
    }
    drawLeg(ctx, L, far) {
      const c = this.css;
      ctx.fillStyle = far ? c.far : c.coat;
      limb(ctx, L.hx, L.hy, L.kx, L.ky, L.front ? 15 : 19, 10.5);
      limb(ctx, L.kx, L.ky, L.fx, L.fy, 10.5, 8);
      ctx.fillStyle = far ? c.far : c.dark; ctx.beginPath(); ctx.ellipse(L.fx + 2.6, L.fy - 1.6, 6.8, 4.4, 0, 0, TAU); ctx.fill();
      // leg spots
      ctx.fillStyle = 'rgba(42,26,16,0.8)'; ctx.beginPath();
      const mx = (L.hx + L.kx) / 2, my = (L.hy + L.ky) / 2;
      ctx.moveTo(mx + 1.6, my); ctx.arc(mx, my, 1.6, 0, TAU);
      ctx.moveTo(L.kx + 3.8, L.ky + 4); ctx.arc(L.kx + 2.4, L.ky + 4, 1.4, 0, TAU); ctx.fill();
    }

    render(ctx, app) {
      const w = app.world, P = this.pose, t = w.time, c = this.css, st = this.stand;
      const lie = clamp(P.lie, 0, 1), climb = clamp(P.climb, 0, 1), drop = lie * 28 + P.crouch * 12 * (1 - climb);
      const run = this.gallop;
      const bob = (1 - st) * (1 - climb) * Math.sin(this.phase * TAU * (run > 0.5 ? 1 : 2)) * (1.4 + run * 2.2) * (1 - lie);
      this.computeLegs();
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      this.drawLeg(ctx, this.legs[0], true); this.drawLeg(ctx, this.legs[1], true);
      this.drawTail(ctx, t, drop + bob);
      ctx.save(); ctx.translate(0, bob);
      // torso
      const g = ctx.createLinearGradient(0, -78 + drop, 0, -32 + drop);
      g.addColorStop(0, c.dark); g.addColorStop(0.45, c.coat); g.addColorStop(1, c.belly);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(48, -71 + drop);
      ctx.bezierCurveTo(26, -77 + drop, -14, -74 + drop, -44, -71 + drop);
      ctx.bezierCurveTo(-62, -69 + drop, -75, -61 + drop, -74, -48 + drop);
      ctx.bezierCurveTo(-72, -38 + drop, -63, -33 + drop, -50, -33 + drop);
      ctx.bezierCurveTo(-26, -35 + drop, 6, -29 + drop, 30, -32 + drop);
      ctx.bezierCurveTo(51, -34 + drop, 63, -46 + drop, 60, -59 + drop);
      ctx.bezierCurveTo(59, -66 + drop, 54, -70 + drop, 48, -71 + drop);
      ctx.closePath(); ctx.fill();
      // rosettes (clipped to the body outline)
      ctx.save(); ctx.clip();
      ctx.translate(0, drop);
      ctx.fillStyle = 'rgba(178,118,36,0.55)'; ctx.beginPath();
      for (let i = 0; i < ROSETTES.length; i++) { const r = ROSETTES[i]; ctx.moveTo(r[0] + r[2] * 0.7, r[1]); ctx.ellipse(r[0], r[1], r[2] * 0.7, r[3] * 0.7, r[4], 0, TAU); }
      ctx.fill();
      ctx.strokeStyle = 'rgba(32,18,10,0.92)'; ctx.lineWidth = 2; ctx.beginPath();
      for (let i = 0; i < ROSETTES.length; i++) { const r = ROSETTES[i]; ctx.moveTo(r[0] + r[2], r[1]); ctx.ellipse(r[0], r[1], r[2], r[3], r[4], 0.35, TAU - 0.35); }
      ctx.stroke();
      ctx.fillStyle = 'rgba(32,18,10,0.85)'; ctx.beginPath();
      for (let i = 0; i < DOTS.length; i++) { const d = DOTS[i], x = -66 + d[0] * 120, y = -39 + d[1] * 6; ctx.moveTo(x + d[2], y); ctx.arc(x, y, d[2], 0, TAU); }
      ctx.fill();
      ctx.fillStyle = 'rgba(255,240,200,0.12)'; ctx.beginPath(); ctx.ellipse(-8, -66, 44, 4.5, 0, 0, TAU); ctx.fill();
      ctx.restore();
      const env = app.weather.env;
      if (env.snowCover > 0.2 && env.snow > 0.1) { ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3.5; ctx.beginPath(); ctx.moveTo(48, -71 + drop); ctx.bezierCurveTo(26, -77 + drop, -14, -74 + drop, -44, -71 + drop); ctx.stroke(); }
      ctx.restore();
      ctx.save(); ctx.translate(0, bob * 0.5); this.drawLeg(ctx, this.legs[2], false); this.drawLeg(ctx, this.legs[3], false); ctx.restore();
      this.drawHead(ctx, t, drop + bob);
    }

    drawTail(ctx, t, drop) {
      const c = this.css, lie = this.pose.lie, climb = this.pose.climb;
      const sw = Math.sin(t * 2.1 + this.tailPh) * (0.5 + Math.min(1, this.speed / 90));
      const rx = -70, ry = -60 + drop;
      let c1x, c1y, c2x, c2y, ex, ey;
      if (lie > 0.5) {                                    // hangs down from the branch and swings lazily
        const s2 = Math.sin(t * 1.3 + this.tailPh);
        c1x = rx - 16; c1y = ry + 6; c2x = rx - 22 + s2 * 6; c2y = ry + 36; ex = rx - 18 + s2 * 12; ey = ry + 66 - (1 - lie) * 20;
      } else if (this.gallop > 0.5) {                     // tail streams behind a running leopard
        c1x = rx - 22; c1y = ry - 2; c2x = rx - 50; c2y = ry - 6 + sw * 4; ex = rx - 76; ey = ry - 12 + sw * 8;
      } else {                                            // hangs low with an upward curl at the tip
        c1x = rx - 18; c1y = ry + 8; c2x = rx - 44; c2y = ry + 34 + sw * 3; ex = rx - 66 + sw * 4; ey = ry + 10 + sw * 10;
      }
      ctx.strokeStyle = c.coat; ctx.lineWidth = 6.4;
      ctx.beginPath(); ctx.moveTo(rx, ry); ctx.bezierCurveTo(c1x, c1y, c2x, c2y, ex, ey); ctx.stroke();
      // dark rings + white tip
      ctx.strokeStyle = 'rgba(32,18,10,0.9)'; ctx.lineWidth = 2.6; ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const u = 0.3 + k * 0.12, v = 1 - u;
        const px = v * v * v * rx + 3 * v * v * u * c1x + 3 * v * u * u * c2x + u * u * u * ex, py = v * v * v * ry + 3 * v * v * u * c1y + 3 * v * u * u * c2y + u * u * u * ey;
        const tx = 3 * v * v * (c1x - rx) + 6 * v * u * (c2x - c1x) + 3 * u * u * (ex - c2x), ty = 3 * v * v * (c1y - ry) + 6 * v * u * (c2y - c1y) + 3 * u * u * (ey - c2y), tl = Math.hypot(tx, ty) || 1;
        ctx.moveTo(px - ty / tl * 3.4, py + tx / tl * 3.4); ctx.lineTo(px + ty / tl * 3.4, py - tx / tl * 3.4);
      }
      ctx.stroke();
      ctx.fillStyle = '#f4ead0'; ctx.beginPath(); ctx.arc(ex, ey, 3.8, 0, TAU); ctx.fill();
    }

    drawHead(ctx, t, drop) {
      const P = this.pose, c = this.css, up = P.headUp, lie = P.lie, climb = P.climb;
      const hx = 69 + lie * 2 + (up < 0 ? up * 7 : 0) - P.crouch * 4, hy = -69 + drop * 0.95 - up * 13 + (up < 0 ? 2 : 0);
      const pitch = -up * 0.22;
      ctx.fillStyle = c.coat; limb(ctx, 42, -60 + drop, hx - 3, hy + 3, 36, 27);
      ctx.save(); ctx.translate(hx, hy); ctx.rotate(pitch);
      // far ear + near ear
      ctx.fillStyle = '#2a1a10'; ctx.beginPath(); ctx.ellipse(-3, -13.8, 5.4, 5.6, 0.1, 0, TAU); ctx.fill();
      ctx.fillStyle = c.coat; ctx.beginPath(); ctx.ellipse(-4.4, -12, 5.6, 5.6, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(245,225,200,0.85)'; ctx.beginPath(); ctx.ellipse(-4, -12, 2.9, 3, 0, 0, TAU); ctx.fill();
      // skull + muzzle
      ctx.fillStyle = c.coat; ctx.beginPath(); ctx.ellipse(0, 0, 15.6, 13.6, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = c.belly; ctx.beginPath(); ctx.ellipse(12, 4, 10.5, 7.6, 0.08, 0, TAU); ctx.fill();
      ctx.fillStyle = c.coat; ctx.beginPath(); ctx.ellipse(10.6, -1.6, 8.4, 4.4, 0.15, 0, TAU); ctx.fill();
      // jaw / chin (white)
      ctx.fillStyle = '#f7f0dc'; ctx.beginPath(); ctx.ellipse(11, 9, 7, 3.2, 0.1, 0, TAU); ctx.fill();
      // nose + mouth
      ctx.fillStyle = '#c47a78'; ctx.beginPath(); ctx.moveTo(19.2, -2.8); ctx.quadraticCurveTo(23.6, -2.6, 22.8, 0.6); ctx.quadraticCurveTo(21, 2.6, 19, 1); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#30201c'; ctx.beginPath(); ctx.ellipse(21.3, -1.2, 1.6, 0.9, 0, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(42,26,16,0.85)'; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(20.4, 1.8); ctx.quadraticCurveTo(16, 7.4, 8, 7); ctx.stroke();
      // head spots
      ctx.fillStyle = 'rgba(34,20,12,0.85)'; ctx.beginPath();
      const hs = [[-2, -8], [3, -10], [-8, -3], [0, -3.4], [-6, 5], [4, 7.4], [14, -3.5], [11, 2.4]];
      for (let i = 0; i < hs.length; i++) { ctx.moveTo(hs[i][0] + 1.1, hs[i][1]); ctx.arc(hs[i][0], hs[i][1], 1.1, 0, TAU); }
      ctx.fill();
      // eye + tear line
      const eyeOpen = this.blink > 0 ? 0.2 : 1;
      ctx.fillStyle = '#1c130e'; ctx.beginPath(); ctx.ellipse(6, -4, 3.5, 2.4 * eyeOpen, 0.1, 0, TAU); ctx.fill();
      if (eyeOpen > 0.5) { ctx.fillStyle = '#d8d23a'; ctx.beginPath(); ctx.ellipse(6.4, -4, 2.1, 1.9, 0, 0, TAU); ctx.fill(); ctx.fillStyle = '#100a08'; ctx.beginPath(); ctx.arc(6.7, -4, 1, 0, TAU); ctx.fill(); ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fillRect(6.2, -5, 0.8, 0.8); }
      ctx.strokeStyle = 'rgba(30,18,12,0.9)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(7.5, -1.6); ctx.quadraticCurveTo(10, 4, 10.4, 8); ctx.stroke();
      ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(1.5, -7.2); ctx.quadraticCurveTo(6, -8.6, 11, -6.4); ctx.stroke();
      ctx.restore();
    }
  }

  Leopard.SPECIES = 'leopard';
  SV.Leopard = Leopard;
})(window.SV = window.SV || {});
