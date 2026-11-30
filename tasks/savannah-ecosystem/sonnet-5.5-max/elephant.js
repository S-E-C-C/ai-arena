/* ==========================================================================
 * elephant.js  -  Elephant (herd animal): huge, slow, stays with the family (matriarch + adult + calf).
 *
 * States:  walk | raise (trunk up + trumpet) | graze (pull grass with the trunk) | spray (dust / water bath) |
 *          alert (ears spread) | approachWater -> drink (dip, suck, curl, spray over the back)
 * Trunk:   9 jointed segments; the pose is a weighted blend of three angle sets (hang / up / down) that is
 *          eased every frame, so any state change morphs smoothly instead of snapping.
 * Season:  dry = dust baths + long visits to the waterhole, tight herd;  wet = trunk raising / spraying play.
 * ========================================================================== */
(function (SV) {
  'use strict';
  const { clamp, lerp, smoothstep, damp, rr, chance, TAU, limb, ik2, stepFoot, tone, hex } = SV;

  const SKIN = hex('#8d9096'), SKIN_D = hex('#6c7076'), SKIN_L = hex('#aaaeb3'), EAR_IN = hex('#b5a09e');
  const KNEE_FWD = -1, N = 9, D2R = Math.PI / 180;
  const LIFT = 24;      // the torso sits LIFT units above the hip joints => long pillar legs
  // trunk angle sets in degrees (0 = forward, 90 = straight down, negative = up)
  const HANG = [46, 56, 64, 70, 74, 72, 62, 48, 30];
  const UP = [-48, -60, -70, -80, -88, -98, -110, -124, -140];
  const DOWN = [56, 64, 70, 76, 82, 86, 90, 94, 98];
  const ik = { kx: 0, ky: 0, fx: 0, fy: 0 }, sf = { x: 0, y: 0 }, tmpc = [0, 0, 0], tip = { x: 0, y: 0 };

  class Elephant extends SV.Animal {
    constructor(app, group, o) {
      super(app, group, o);
      this.calf = !!o.calf;
      this.shadowW = 130; this.puffSize = this.calf ? 12 : 18; this.strideWalk = 34; this.strideRun = 56;
      this.pose = { up: 0, down: 0, ear: 0, mouth: 0, dip: 0 };
      this.poseT = { up: 0, down: 0, ear: 0, mouth: 0, dip: 0 };
      this.poseRate = { up: 2.4, down: 2.6, ear: 3, mouth: 6, dip: 3 };
      this.legs = [{}, {}, {}, {}];
      this.css = { skin: '', dark: '', light: '', ear: '', tusk: '#efe6d0' };
      this.trunkAng = new Float32Array(N);
      this.earPh = rr(0, TAU); this.tailPh = rr(0, TAU);
      this.sprayT = 0; this.trumpet = 0; this.trumpetT = 0;
      this.speedRate = 1.1; this.bodyOff = -LIFT; this.tipX = 150; this.tipY = -20;
    }

    stateSpeed() {
      switch (this.state) {
        case 'raise': return 0.55;
        case 'graze': return 0.4;
        case 'spray': return 0.35;
        case 'alert': return 0.5;
        case 'drink': return 0;
        default: return 1;
      }
    }
    customSpeed(mods) {
      if (this.state !== 'approachWater') return null;
      const slot = this.drinkSlot; if (!slot) return null;
      const p = this.app.animals.slotPos(slot, {}), ahead = p.x - this.x;
      return ahead > 3 ? clamp(ahead * 0.26, 4, this.baseSpeed * mods.speed * 0.85) : 0;   // gain < speedRate/4: no overshoot
    }

    onEnter(name) {
      const P = this.poseT;
      this.trumpet = 0; this.sprayT = 0;
      switch (name) {
        case 'raise': P.up = 1; P.down = 0; P.ear = 1; P.mouth = 1; break;
        case 'graze': P.up = 0; P.down = 1; P.ear = 0; P.mouth = 0; break;
        case 'spray': P.up = 0; P.down = 1; P.ear = 0.3; P.mouth = 0; break;
        case 'alert': P.up = 1; P.down = 0; P.ear = 1; P.mouth = 0; break;      // sniffs the air, trunk held up like a periscope
        case 'drink': P.up = 0; P.down = 1; P.ear = 0; P.mouth = 0; break;
        default: P.up = 0; P.down = 0; P.ear = 0; P.mouth = 0; break;
      }
    }

    onThunder(strength) {
      if ((this.state === 'walk') && chance(0.26 * strength)) this.setState(chance(0.6) ? 'raise' : 'alert', rr(1.8, 2.6));
    }

    think(dt, mods) {
      const am = this.app.animals, season = this.app.season;
      switch (this.state) {
        case 'walk': {
          this.actT -= dt;
          if (this.actT <= 0 && this.fear < 0.3) this.chooseAction(mods);
          break;
        }
        case 'raise': case 'alert': {
          if (this.state === 'raise' && this.stateT > 0.25 && this.trumpet === 0) { this.trumpet = 1; this.trumpetT = 0; }
          if (this.stateT > this.stateDur) { this.setState('walk'); this.nextAction(mods, 9, 18); }
          break;
        }
        case 'graze': case 'spray': {
          if (this.state === 'spray') this.updateSpray(dt);
          if (this.stateT > this.stateDur) { this.setState('walk'); this.nextAction(mods, 9, 18); }
          break;
        }
        case 'approachWater': {
          const slot = this.drinkSlot;
          if (!slot || this.fear > 0.5) { am.freeSlot(this); this.laneOverride = null; this.setState('walk'); break; }
          const p = am.slotPos(slot, {});
          this.laneOverride = p.d;
          // give up when the slot is behind us, or after 24 s (e.g. queued behind another animal): never get stuck
          if (p.x - this.x < -30 || this.stateT > 24) { am.freeSlot(this); this.laneOverride = null; this.setState('walk'); this.nextAction(mods, 8, 14); }
          else if (Math.abs(p.x - this.x) < 14 && Math.abs(this.d - p.d) < 0.025 && this.speed < 8) this.setState('drink', rr(6, 9.5));
          break;
        }
        case 'drink': {
          this.updateDrink(dt);
          if (this.stateT > this.stateDur || this.fear > 0.45) { am.freeSlot(this); this.laneOverride = null; this.setState('walk'); this.nextAction(mods, 12, 22); }
          break;
        }
        default: this.setState('walk');
      }
    }

    chooseAction(mods) {
      const app = this.app, am = app.animals, pond = app.environment.pond, dry = 1 - app.season.t;
      const wRaise = 0.5 * mods.play * (this.calf ? 1.6 : 1) + 0.9 * mods.alert * 0.5;
      const wGraze = 0.8;
      const wSpray = (0.3 + 0.9 * dry) * (0.4 + 0.6 * mods.play) + app.weather.env.rain * 0.8;
      const wAlert = 0.25 + 1.5 * mods.alert;
      const near = this.x > pond.x - pond.rx * 1.0 - 200 && this.x < pond.x + pond.rx * 0.6;
      const wDrink = near ? 3.4 * mods.drink : 0;
      const tot = wRaise + wGraze + wSpray + wAlert + wDrink;
      let r = Math.random() * tot;
      if ((r -= wRaise) < 0) { this.setState('raise', rr(2.2, 3.2)); return; }
      if ((r -= wGraze) < 0) { this.setState('graze', rr(4, 7)); return; }
      if ((r -= wSpray) < 0) { this.setState('spray', rr(4.5, 6.5)); return; }
      if ((r -= wAlert) < 0) { this.setState('alert', rr(2, 3)); return; }
      if (am.claimSlot(this, 0, 8, 560)) { this.setState('approachWater'); return; }
      this.nextAction(mods, 8, 14);
    }

    /** trunk tip position in local coordinates (used to place splashes / dust) */
    tipLocal(out) { out.x = this.tipX; out.y = this.tipY; return out; }

    /** drinking cycle: dip -> suck -> lift & curl over the back -> spray -> dip ... */
    updateDrink(dt) {
      const T = 3.4, c = (this.stateT % T) / T, P = this.poseT;
      if (c < 0.52) { P.down = 1; P.up = 0; }                       // dip the trunk into the water (and suck)
      else if (c < 0.86) { P.down = 0; P.up = 0.55; this.sprayAt(dt, 0.5); }   // lift, curl back and spray over the shoulders
      else { P.down = 1; P.up = 0; }
      P.ear = 0.1;
      // ripples where the trunk tip touches the water
      if (c < 0.5 && this.pose.down > 0.8) { this.puffT -= dt; if (this.puffT <= 0) { this.puffT = 0.45; this.worldTip(tip); this.app.particles.ripple(tip.x, tip.y + 2, 8 * this.scale + 6, 5, 0.9); } }
    }
    updateSpray(dt) {
      const T = 3.0, c = (this.stateT % T) / T, P = this.poseT;
      if (c < 0.4) { P.down = 1; P.up = 0; }
      else if (c < 0.9) { P.down = 0; P.up = 0.5; this.sprayAt(dt, 1); }
      else { P.down = 1; P.up = 0; }
    }
    /** emit dust (dry) or water (wet) from the trunk tip, thrown backwards over the body */
    sprayAt(dt, strength) {
      const app = this.app, env = app.weather.env, P = app.particles;
      this.sprayT -= dt;
      if (this.sprayT > 0) return;
      this.sprayT = 0.05;
      this.worldTip(tip);
      const sc = this.scale, wet = env.wetness > 0.3 || env.rain > 0.2 || this.state === 'drink' || app.season.t > 0.55;
      const gy = app.world.groundY(this.d);
      if (wet) { P.drop(tip.x, tip.y, -rr(10, 70) * sc, -rr(60, 130) * sc, gy, rr(1.5, 2.6)); }
      else { P.puff(tip.x, tip.y, 5 * sc, 7 * sc, 0.5, rr(0.9, 1.6), 0, -rr(20, 60) * sc, -rr(10, 40) * sc, 1); }
    }
    worldTip(out) {
      const w = this.app.world;
      out.x = this.x + w.shiftAt(this.d) + this.tipX * this.scale;
      out.y = w.groundY(this.d) + this.tipY * this.scale;
      return out;
    }

    updatePose(dt) {
      this.earPh += dt * (1.3 + this.pose.ear * 3.4 + this.speed * 0.02);
      if (this.state === 'walk') { this.poseT.ear = this.startle * 0.9 + this.fear * 0.8; this.poseT.up = (this.fear > 0.35 || this.startle > 0.6) ? 1 : 0; this.poseT.down = 0; }
      if (this.trumpet > 0) { this.trumpetT += dt; if (this.trumpetT > 1.7) this.trumpet = 0; }
    }

    updateLook(dt) {
      super.updateLook(dt);
      const c = this.css, wet = this.wet, dust = this.dust, k = this.calf ? 1.08 : 1;
      c.skin = tone(SKIN, k, wet, dust * 1.8, tmpc); c.dark = tone(SKIN_D, k, wet, dust * 1.4, tmpc); c.light = tone(SKIN_L, k, wet * 0.6, dust * 1.8, tmpc);
      c.ear = tone(EAR_IN, 1, wet, dust, tmpc); c.far = tone(SKIN_D, 0.95, wet, dust * 1.4, tmpc);
    }

    /* ----------------------------------------------------------- drawing */
    computeLegs() {
      const st = this.stand, ph = this.phase, stride = this.stride, lift = 6 + 3 * smoothstep(20, 50, this.speed);
      const offs = [0.5, 0.75, 0.0, 0.25];
      for (let i = 0; i < 4; i++) {
        const L = this.legs[i], front = (i & 1) === 1, far = i < 2;
        const hx = (front ? 62 : -62) + (far ? 5 : 0), hy = front ? -104 : -108;
        stepFoot(ph + offs[i], stride, lift, sf);
        const fx = hx + sf.x * (1 - st) + (front ? 2 : -2) * st, fy = sf.y * (1 - st);
        ik2(hx, hy, fx, fy, 55, 55, KNEE_FWD, ik);
        L.hx = hx; L.hy = hy; L.kx = ik.kx; L.ky = ik.ky; L.fx = ik.fx; L.fy = ik.fy; L.front = front;
      }
    }
    drawLeg(ctx, L, far) {
      const c = this.css;
      ctx.fillStyle = far ? c.far : c.skin;
      limb(ctx, L.hx, L.hy, L.kx, L.ky, L.front ? 44 : 48, 36);
      limb(ctx, L.kx, L.ky, L.fx, L.fy - 4, 36, 33);
      // foot + toenails
      ctx.fillStyle = far ? c.far : c.dark;
      ctx.beginPath(); ctx.ellipse(L.fx + 1, L.fy - 3, 21, 8, 0, 0, TAU); ctx.fill();
      if (!far) { ctx.fillStyle = '#d9d2c4'; ctx.beginPath(); ctx.ellipse(L.fx + 12, L.fy - 4, 3.6, 3, 0, 0, TAU); ctx.ellipse(L.fx + 3, L.fy - 3.5, 3.4, 3, 0, 0, TAU); ctx.ellipse(L.fx - 6, L.fy - 3.5, 3.2, 2.8, 0, 0, TAU); ctx.fill(); }
    }

    render(ctx, app) {
      const w = app.world, t = w.time, c = this.css, P = this.pose, st = this.stand;
      const bob = (1 - st) * Math.sin(this.phase * TAU * 2) * 1.8;
      this.computeLegs();
      this.bodyOff = bob - LIFT;                 // body frame offset (the torso is lifted above the hips)
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      this.drawLeg(ctx, this.legs[0], true); this.drawLeg(ctx, this.legs[1], true);
      this.drawTail(ctx, t, bob - LIFT);
      ctx.save(); ctx.translate(0, bob - LIFT);
      // torso
      const g = ctx.createLinearGradient(0, -178, 0, -56);
      g.addColorStop(0, c.light); g.addColorStop(0.35, c.skin); g.addColorStop(1, c.dark);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(78, -168);
      ctx.bezierCurveTo(40, -179, -20, -177, -64, -165);
      ctx.bezierCurveTo(-97, -157, -114, -132, -109, -102);
      ctx.bezierCurveTo(-107, -84, -99, -69, -86, -64);
      ctx.bezierCurveTo(-40, -58, 20, -56, 66, -62);
      ctx.bezierCurveTo(90, -70, 99, -100, 95, -130);
      ctx.bezierCurveTo(93, -150, 88, -162, 78, -168);
      ctx.closePath(); ctx.fill();
      // skin folds + muscle shading
      ctx.strokeStyle = 'rgba(40,44,52,0.2)'; ctx.lineWidth = 1.5; ctx.beginPath();
      for (let i = 0; i < 6; i++) { const x0 = -86 + i * 26; ctx.moveTo(x0, -150 + (i % 2) * 8); ctx.quadraticCurveTo(x0 + 10, -128 + i * 3, x0 + 3, -96 + (i % 3) * 6); }
      ctx.stroke();
      ctx.fillStyle = 'rgba(30,34,44,0.12)'; ctx.beginPath(); ctx.ellipse(-60, -100, 42, 48, 0, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(58, -104, 28, 40, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.1)'; ctx.beginPath(); ctx.ellipse(-8, -158, 70, 9, 0, 0, TAU); ctx.fill();
      const env = app.weather.env;
      if (env.snowCover > 0.2 && env.snow > 0.1) { ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(78, -168); ctx.bezierCurveTo(40, -179, -20, -177, -64, -165); ctx.stroke(); }
      ctx.restore();
      ctx.save(); ctx.translate(0, bob * 0.5);
      this.drawLeg(ctx, this.legs[2], false); this.drawLeg(ctx, this.legs[3], false);
      ctx.restore();
      ctx.save(); ctx.translate(0, bob - LIFT);
      this.drawEarAndHead(ctx, t);
      ctx.restore();
    }

    drawTail(ctx, t, bob) {
      const c = this.css, sw = Math.sin(t * 1.4 + this.tailPh) * (3 + this.speed * 0.1);
      const rx = -106, ry = -134 + bob;
      ctx.strokeStyle = c.dark; ctx.lineWidth = 5; ctx.beginPath();
      ctx.moveTo(rx, ry); ctx.bezierCurveTo(rx - 10, ry + 20, rx - 8 + sw, ry + 44, rx - 6 + sw * 1.6, ry + 66); ctx.stroke();
      ctx.strokeStyle = '#2d2a28'; ctx.lineWidth = 1.2; ctx.beginPath();
      for (let i = -2; i <= 2; i++) { ctx.moveTo(rx - 6 + sw * 1.6, ry + 64); ctx.lineTo(rx - 6 + sw * 1.6 + i * 3 + sw * 0.4, ry + 80 + Math.abs(i)); }
      ctx.stroke();
    }

    /** head + ear + trunk + tusks; the head is drawn in its own frame (origin = centre of the face) */
    drawEarAndHead(ctx, t) {
      const P = this.pose, c = this.css, calf = this.calf;
      const dip = P.dip + P.down * 6, hs = calf ? 1.14 : 1;
      // ---- ear (behind the head, hangs over the shoulder), flapping
      const flap = Math.sin(this.earPh) * (0.05 + P.ear * 0.14) + P.ear * -0.2;
      ctx.save();
      ctx.translate(92, -150 + dip * 0.5); ctx.rotate(flap);
      const es = calf ? 0.82 : 1.18;
      ctx.scale(es, es * (1 + P.ear * 0.05));
      ctx.fillStyle = c.skin;
      ctx.beginPath();
      ctx.moveTo(0, -4); ctx.bezierCurveTo(-24, -22, -66, -16, -74, 14); ctx.bezierCurveTo(-82, 42, -62, 76, -38, 82);
      ctx.bezierCurveTo(-20, 86, -4, 64, 2, 34); ctx.bezierCurveTo(4, 20, 4, 6, 0, -4); ctx.closePath(); ctx.fill();
      ctx.fillStyle = c.ear; ctx.globalAlpha = 0.55;
      ctx.beginPath(); ctx.moveTo(-6, 2); ctx.bezierCurveTo(-26, -10, -58, -6, -64, 16); ctx.bezierCurveTo(-70, 40, -54, 68, -38, 72); ctx.bezierCurveTo(-24, 74, -10, 56, -4, 32); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(60,40,44,0.35)'; ctx.lineWidth = 1.1; ctx.beginPath();
      ctx.moveTo(-6, 6); ctx.quadraticCurveTo(-30, 14, -54, 30); ctx.moveTo(-6, 16); ctx.quadraticCurveTo(-26, 34, -44, 58); ctx.moveTo(-8, 8); ctx.quadraticCurveTo(-34, 4, -62, 10); ctx.stroke();
      ctx.strokeStyle = c.dark; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(0, -4); ctx.bezierCurveTo(-24, -22, -66, -16, -74, 14); ctx.stroke();
      ctx.restore();
      // ---- head
      ctx.save();
      ctx.translate(110, -130 + dip); ctx.rotate(P.down * 0.07 - P.up * 0.1); ctx.scale(hs, hs);
      ctx.fillStyle = c.skin;
      ctx.beginPath();
      ctx.moveTo(-30, -40); ctx.bezierCurveTo(-12, -62, 28, -62, 42, -30); ctx.bezierCurveTo(48, -16, 48, 2, 44, 18);
      ctx.bezierCurveTo(40, 32, 28, 42, 14, 44); ctx.bezierCurveTo(-4, 46, -18, 34, -22, 16); ctx.bezierCurveTo(-26, 0, -34, -20, -30, -40); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.beginPath(); ctx.ellipse(8, -42, 30, 9, -0.1, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(30,34,44,0.14)'; ctx.beginPath(); ctx.ellipse(34, 24, 18, 14, 0.4, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(40,44,52,0.28)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(4, -48); ctx.quadraticCurveTo(14, -34, 6, -22); ctx.moveTo(20, -50); ctx.quadraticCurveTo(30, -34, 26, -20); ctx.moveTo(30, -2); ctx.quadraticCurveTo(38, 4, 40, 14); ctx.stroke();
      // mouth + eye
      ctx.strokeStyle = 'rgba(30,24,26,0.7)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(42, 28); ctx.quadraticCurveTo(30, 36 + P.mouth * 6, 14, 32 + P.mouth * 8); ctx.stroke();
      if (P.mouth > 0.4) { ctx.fillStyle = '#6a2a30'; ctx.beginPath(); ctx.moveTo(40, 27); ctx.quadraticCurveTo(28, 34, 14, 31); ctx.quadraticCurveTo(26, 42, 40, 36); ctx.closePath(); ctx.fill(); }
      ctx.fillStyle = '#17120f'; ctx.beginPath(); ctx.ellipse(27, -7, 4.6, 4, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = '#5a3a22'; ctx.beginPath(); ctx.arc(27.6, -7, 2.4, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.fillRect(28.4, -8.4, 1.4, 1.4);
      ctx.strokeStyle = 'rgba(50,54,62,0.5)'; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo(20, -13); ctx.quadraticCurveTo(28, -15, 35, -9); ctx.stroke();
      // tusks (not on the calf)
      if (!calf) {
        ctx.fillStyle = c.tusk; ctx.strokeStyle = 'rgba(80,70,50,0.35)'; ctx.lineWidth = 0.8;
        ctx.beginPath(); ctx.moveTo(34, 28); ctx.bezierCurveTo(56, 30, 70, 44, 74, 62); ctx.lineTo(69, 62); ctx.bezierCurveTo(64, 48, 52, 40, 32, 36); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
      ctx.restore();
      // ---- trunk (in the body frame; base follows the head)
      this.drawTrunk(ctx, 110 + 44 * hs, -130 + dip + 18 * hs, hs);
    }

    drawTrunk(ctx, bx, by, hs) {
      const P = this.pose, c = this.css, t = this.app.world.time, calf = this.calf;
      const wUp = P.up, wDown = P.down, wHang = Math.max(0, 1 - wUp - wDown), tot = wUp + wDown + wHang || 1;
      const seg = (calf ? 13.5 : 17.5) * hs, ang = this.trunkAng, swing = (this.state === 'graze' ? 0.9 : 0.4) + this.startle * 0.8;
      for (let i = 0; i < N; i++) {
        const f = i / (N - 1);
        let a = (HANG[i] * wHang + UP[i] * wUp + DOWN[i] * wDown) / tot;
        a += Math.sin(t * 1.5 - i * 0.55 + this.seed) * (3 + f * 7) * swing * (wHang + wDown * 0.5 + 0.2) + (this.state === 'graze' ? Math.sin(t * 3.2) * 6 * f * wDown : 0);
        ang[i] = a * D2R;
      }
      let x = bx, y = by;
      ctx.fillStyle = c.skin;
      for (let i = 0; i < N; i++) {
        const w0 = (calf ? 17 : 24) * (1 - i / N * 0.52) * hs, w1 = (calf ? 17 : 24) * (1 - (i + 1) / N * 0.52) * hs;
        const nx = x + Math.cos(ang[i]) * seg, ny = y + Math.sin(ang[i]) * seg;
        limb(ctx, x, y, nx, ny, w0, w1);
        if (i % 2 === 1) { ctx.strokeStyle = 'rgba(40,44,52,0.28)'; ctx.lineWidth = 1; ctx.beginPath(); const pa = ang[i] + Math.PI / 2; ctx.moveTo(x + Math.cos(pa) * w0 * 0.42, y + Math.sin(pa) * w0 * 0.42); ctx.lineTo(x - Math.cos(pa) * w0 * 0.42, y - Math.sin(pa) * w0 * 0.42); ctx.stroke(); }
        x = nx; y = ny;
      }
      // tip finger
      const a = ang[N - 1];
      ctx.fillStyle = c.dark; ctx.beginPath(); ctx.ellipse(x + Math.cos(a) * 3, y + Math.sin(a) * 3, 6 * hs, 4 * hs, a, 0, TAU); ctx.fill();
      this.tipX = x; this.tipY = y + this.bodyOff;
      // trumpet sound arcs
      if (this.trumpet > 0) {
        const k = this.trumpetT / 1.7;
        ctx.strokeStyle = 'rgba(255,255,255,' + ((1 - k) * 0.7).toFixed(3) + ')'; ctx.lineWidth = 2;
        for (let i = 0; i < 3; i++) { const r = 14 + (k * 60 + i * 16) % 52; ctx.beginPath(); ctx.arc(x + 4, y - 6, r, -2.2, -0.9); ctx.stroke(); }
      }
    }

    /** the trunk swings far forward while it blends between hanging and raised, so the reach depends on the pose */
    extents(lookahead, out) {
      const w = this.app.world, sc = this.scale, x = this.x + w.shiftAt(this.d), up = this.pose.up;
      const front = (up > 0.04 && up < 0.92) ? 322 : 252;
      out.lo = x - 132 * sc; out.hi = x + front * sc + this.speed * lookahead * 1.15;
      return out;
    }

    iconAnchor(out) {
      const w = this.app.world, P = this.pose;
      out.x = this.x + w.shiftAt(this.d) + 112 * this.scale;
      out.y = w.groundY(this.d) - (210 - P.down * 4) * this.scale - 10;
      return out;
    }
  }

  Elephant.SPECIES = 'elephant';
  SV.Elephant = Elephant;
})(window.SV = window.SV || {});
