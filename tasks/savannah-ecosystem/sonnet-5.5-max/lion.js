/* ==========================================================================
 * lion.js  -  Lion (pride animal): slow, social, rests often, patrols, drinks at the waterhole, roars.
 *
 * States:  walk -> prowl (slow patrol) | rest (lies down, pride mates tend to rest together) |
 *          alert (head up) | roar | approachWater -> drink
 * Season:  dry  = more resting & drinking, tight pride;   wet = fewer rests, looser spacing, more roaring/play
 * Weather: storms/tornado wake sleepers and make the pride huddle / run; snow slows everything.
 * ========================================================================== */
(function (SV) {
  'use strict';
  const { clamp, lerp, smoothstep, damp, rr, chance, TAU, limb, ik2, stepFoot, tone, hex } = SV;

  const COAT = hex('#d6a45a'), COAT_L = hex('#ebcf9c'), COAT_D = hex('#b98642'), FEM = hex('#d2a665'), MANE = hex('#5a3217'), MANE_M = hex('#7a4a22'), MANE_L = hex('#a06a32');
  const KNEE_FWD = -1;
  const ik = { kx: 0, ky: 0, fx: 0, fy: 0 }, sf = { x: 0, y: 0 }, tmpc = [0, 0, 0];

  class Lion extends SV.Animal {
    constructor(app, group, o) {
      super(app, group, o);
      this.male = !!o.male;
      this.shadowW = this.male ? 92 : 84; this.puffSize = 7; this.strideWalk = 38; this.strideRun = 70;
      this.pose = { lie: 0, headUp: -0.2, drink: 0, mouth: 0, crouch: 0 };
      this.poseT = { lie: 0, headUp: -0.2, drink: 0, mouth: 0, crouch: 0 };
      this.poseRate = { lie: 2.2, headUp: 3, drink: 3.2, mouth: 9, crouch: 3 };
      this.legs = [{}, {}, {}, {}];
      this.css = { coat: '', belly: '', dark: '', mane: '', maneM: '', maneL: '', paw: '' };
      this.maneSpikes = [];
      for (let i = 0; i < 18; i++) this.maneSpikes.push(rr(0.84, 1.18));
      this.tailPh = rr(0, TAU); this.blink = 0; this.blinkT = rr(2, 6);
      this.nearWater = false;
    }

    /* --------------------------------------------------------- behaviour */
    stateSpeed() {
      switch (this.state) {
        case 'prowl': return 0.55;
        case 'rest': case 'drink': return 0;
        case 'alert': return 0.4;
        case 'roar': return 0.25;
        default: return 1;
      }
    }

    /** speed override while walking to a waterhole slot */
    customSpeed(mods) {
      if (this.state !== 'approachWater') return null;
      const slot = this.drinkSlot; if (!slot) return null;
      const p = this.app.animals.slotPos(slot, {}), ahead = p.x - this.x;
      return ahead > 3 ? clamp(ahead * 0.38, 4, this.baseSpeed * mods.speed * 0.85) : 0;   // gain < speedRate/4: no overshoot
    }

    onEnter(name) {
      const P = this.poseT;
      switch (name) {
        case 'rest': P.lie = 1; P.headUp = 0.45; P.drink = 0; P.mouth = 0; P.crouch = 0; break;
        case 'prowl': P.lie = 0; P.headUp = -0.6; P.crouch = 1; P.drink = 0; P.mouth = 0; break;
        case 'alert': P.lie = 0; P.headUp = 0.95; P.crouch = 0; P.mouth = 0; break;
        case 'roar': P.lie = 0; P.headUp = 1; P.mouth = 1; P.crouch = 0; break;
        case 'drink': P.lie = 0; P.headUp = -0.3; P.drink = 1; P.mouth = 0; P.crouch = 0.3; break;
        case 'approachWater': P.lie = 0; P.headUp = -0.1; P.drink = 0; P.mouth = 0; P.crouch = 0; break;
        default: P.lie = 0; P.headUp = -0.2; P.drink = 0; P.mouth = 0; P.crouch = 0; break;
      }
    }

    onThunder(strength) {
      // thunder mostly just raises the head (see `startle`); only some lions actually stop to look around
      if ((this.state === 'walk' || this.state === 'prowl') && chance(0.22 * strength)) this.setState('alert', rr(1.4, 2.2));
    }

    think(dt, mods) {
      const am = this.app.animals;
      switch (this.state) {
        case 'walk': case 'prowl': {
          if (this.state === 'prowl' && this.stateT > this.stateDur) { this.setState('walk'); this.nextAction(mods, 9, 20); }
          this.actT -= dt;
          if (this.actT <= 0 && this.fear < 0.3) this.chooseAction(mods);
          break;
        }
        case 'rest': {
          // storms / tornado / being left behind wake the sleeper up; the walk simply continues from here
          if (this.stateT > this.stateDur || this.fear > 0.5 || mods.rest < 0.14) { this.setState('walk'); this.nextAction(mods, 10, 22); }
          break;
        }
        case 'alert': case 'roar': {
          if (this.stateT > this.stateDur) { this.setState('walk'); this.nextAction(mods, 8, 18); }
          break;
        }
        case 'approachWater': {
          const slot = this.drinkSlot;
          if (!slot || this.fear > 0.5) { am.freeSlot(this); this.laneOverride = null; this.setState('walk'); break; }
          const p = am.slotPos(slot, {});
          this.laneOverride = p.d;
          // give up when the slot is behind us, or after 22 s (e.g. queued behind another animal): never get stuck
          if (p.x - this.x < -25 || this.stateT > 22) { am.freeSlot(this); this.laneOverride = null; this.setState('walk'); this.nextAction(mods, 8, 14); }
          else if (Math.abs(p.x - this.x) < 12 && Math.abs(this.d - p.d) < 0.025 && this.speed < 8) this.setState('drink', rr(5, 8.5));
          break;
        }
        case 'drink': {
          if (this.stateT > this.stateDur || this.fear > 0.45) { am.freeSlot(this); this.laneOverride = null; this.setState('walk'); this.nextAction(mods, 12, 24); }
          break;
        }
        default: this.setState('walk');
      }
    }

    chooseAction(mods) {
      const app = this.app, am = app.animals, pond = app.environment.pond;
      // contagion: pride mates tend to lie down together
      let mateResting = false;
      for (const m of this.group.members) if (m !== this && m.state === 'rest' && Math.abs(m.x - this.x) < 260) mateResting = true;
      const wRest = 1.15 * mods.rest * (mateResting ? 2.6 : 1);
      const wProwl = 0.7;
      const wAlert = 0.5 + 1.6 * mods.alert;
      const wRoar = (this.male ? 0.26 : 0.1) * (0.5 + mods.play * 0.7) * (1 - mods.alert * 0.6);
      const near = this.x > pond.x - pond.rx - 160 && this.x < pond.x + pond.rx * 0.5;
      const wDrink = near ? 2.8 * mods.drink : 0;
      const tot = wRest + wProwl + wAlert + wRoar + wDrink;
      let r = Math.random() * tot;
      if ((r -= wRest) < 0) { this.setState('rest', rr(4, 7.5) * lerp(1.25, 0.85, app.season.t)); return; }      // short naps
      if ((r -= wProwl) < 0) { this.setState('prowl', rr(6, 10)); return; }
      if ((r -= wAlert) < 0) { this.setState('alert', rr(2, 3.4)); return; }
      if ((r -= wRoar) < 0) { this.setState('roar', 2.3); return; }
      const slot = am.claimSlot(this, 1, 8, 520);
      if (slot) { this.setState('approachWater'); return; }
      this.nextAction(mods, 8, 15);
    }

    updatePose(dt) {
      this.blinkT -= dt; if (this.blinkT < 0) { this.blinkT = rr(2.5, 6); this.blink = 0.14; }
      if (this.blink > 0) this.blink -= dt;
      // cold / scared lions keep the head lower; startle raises it a little even while walking
      if (this.state === 'walk') this.poseT.headUp = -0.2 + this.startle * 0.9 + this.fear * 0.2;
    }

    updateLook(dt) {
      super.updateLook(dt);
      const c = this.css, wet = this.wet, dust = this.dust, base = this.male ? COAT : FEM;
      c.coat = tone(base, 1, wet, dust, tmpc); c.belly = tone(COAT_L, 1, wet * 0.8, dust, tmpc); c.dark = tone(COAT_D, 1, wet, dust, tmpc);
      c.mane = tone(MANE, 1, wet, 0, tmpc); c.maneM = tone(MANE_M, 1, wet, 0, tmpc); c.maneL = tone(MANE_L, 1, wet, 0, tmpc);
      c.paw = tone(COAT_D, 1.04, wet, dust, tmpc); c.far = tone(base, 0.8, wet, dust, tmpc);
    }

    /* ----------------------------------------------------------- drawing */
    computeLegs() {
      const P = this.pose, lie = clamp(P.lie, 0, 1), drop = lie * 30 + P.crouch * 9, st = this.stand, ph = this.phase;
      const lift = 8 + 6 * smoothstep(30, 90, this.speed), stride = this.stride;
      const offs = [0.5, 0.75, 0.0, 0.25], drinkLean = P.drink;
      for (let i = 0; i < 4; i++) {
        const L = this.legs[i], front = (i & 1) === 1, far = i < 2;
        const hx = (front ? 44 : -52) + (far ? 4 : 0), hy = (front ? -54 : -58) + drop;
        stepFoot(ph + offs[i], stride, lift, sf);
        const neutral = front ? 7 + drinkLean * 6 : -3;
        let fx = hx + sf.x * (1 - st) + neutral * st, fy = sf.y * (1 - st);
        ik2(hx, hy, fx, fy, front ? 30 : 34, front ? 32 : 34, KNEE_FWD, ik);
        let kx = ik.kx, ky = ik.ky; fx = ik.fx; fy = ik.fy;
        if (lie > 0.005) {                                   // lying pose: folded limbs resting on the ground
          const lkx = front ? hx - 6 : hx + 22, lky = front ? -7 : -13, lfx = front ? hx + 32 + (far ? 7 : 0) : hx + 40 + (far ? 4 : 0), lfy = front ? -4 : -3;
          kx = lerp(kx, lkx, lie); ky = lerp(ky, lky, lie); fx = lerp(fx, lfx, lie); fy = lerp(fy, lfy, lie);
        }
        L.hx = hx; L.hy = hy; L.kx = kx; L.ky = ky; L.fx = fx; L.fy = fy; L.front = front;
      }
    }

    drawLeg(ctx, L, far) {
      const c = this.css;
      ctx.fillStyle = far ? c.far : c.coat;
      limb(ctx, L.hx, L.hy, L.kx, L.ky, L.front ? 22 : 26, 14);
      limb(ctx, L.kx, L.ky, L.fx, L.fy, 14, 10.5);
      ctx.fillStyle = far ? c.far : c.paw;
      ctx.beginPath(); ctx.ellipse(L.fx + 3.2, L.fy - 2, 8.2, 5.2, 0, 0, TAU); ctx.fill();
      if (!far) { ctx.fillStyle = 'rgba(40,24,12,0.35)'; ctx.fillRect(L.fx + 4, L.fy - 1.1, 5.4, 0.9); }
    }

    render(ctx, app) {
      const w = app.world, P = this.pose, t = w.time, c = this.css, st = this.stand;
      const lie = clamp(P.lie, 0, 1), drop = lie * 30 + P.crouch * 9;
      const bob = (1 - st) * Math.sin(this.phase * TAU * 2) * 1.6 * (1 - lie);
      this.computeLegs();
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      // far legs
      this.drawLeg(ctx, this.legs[0], true); this.drawLeg(ctx, this.legs[1], true);
      // tail (behind the body)
      this.drawTail(ctx, t, drop + bob);
      ctx.save(); ctx.translate(0, bob);
      // torso
      const g = ctx.createLinearGradient(0, -93 + drop, 0, -33 + drop);
      g.addColorStop(0, c.dark); g.addColorStop(0.4, c.coat); g.addColorStop(1, c.belly);
      ctx.fillStyle = g;
      ctx.beginPath();                                    // deep chest, tucked-up waist, round haunch
      ctx.moveTo(54, -90 + drop);
      ctx.bezierCurveTo(32, -95 + drop, -10, -90 + drop, -38, -91 + drop);
      ctx.bezierCurveTo(-62, -92 + drop, -77, -80 + drop, -75, -62 + drop);
      ctx.bezierCurveTo(-73, -50 + drop, -66, -45 + drop, -54, -45 + drop);
      ctx.bezierCurveTo(-34, -46 + drop, -10, -43 + drop, 10, -40 + drop);
      ctx.bezierCurveTo(28, -36 + drop, 46, -29 + drop, 57, -38 + drop);
      ctx.bezierCurveTo(67, -46 + drop, 68, -60 + drop, 65, -72 + drop);
      ctx.bezierCurveTo(64, -81 + drop, 60, -88 + drop, 54, -90 + drop);
      ctx.closePath(); ctx.fill();
      // muscle definition: shoulder + haunch
      ctx.fillStyle = 'rgba(120,70,20,0.13)';
      ctx.beginPath(); ctx.ellipse(-50, -60 + drop, 24, 27, -0.25, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(40, -62 + drop, 18, 24, 0.15, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,240,200,0.14)'; ctx.beginPath(); ctx.ellipse(-8, -82 + drop, 42, 6, 0.02, 0, TAU); ctx.fill();
      if (app.weather.env.snowCover > 0.2 && app.weather.env.snow > 0.1) { ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(54, -90 + drop); ctx.bezierCurveTo(32, -95 + drop, -10, -90 + drop, -38, -91 + drop); ctx.stroke(); }
      ctx.restore();
      // near legs
      ctx.save(); ctx.translate(0, bob * 0.5); this.drawLeg(ctx, this.legs[2], false); this.drawLeg(ctx, this.legs[3], false); ctx.restore();
      this.drawHead(ctx, t, drop + bob);
    }

    drawTail(ctx, t, drop) {
      const c = this.css, sw = Math.sin(t * 1.5 + this.tailPh) * (0.4 + Math.min(1, this.speed / 50) * 0.6), lift = this.pose.headUp > 0.6 ? 14 : 0, lie = this.pose.lie;
      const rx = -74, ry = -66 + drop;
      const c1x = rx - 20, c1y = ry + 4 - lift, c2x = rx - 30 - sw * 6, c2y = ry + 36 - lift * 0.4 + (lie > 0.5 ? -8 : 0);
      const ex = rx - 28 + sw * 12 + lie * 14, ey = Math.min(-4, ry + 58 - lift * 0.3 - lie * 22);
      ctx.strokeStyle = c.dark; ctx.lineWidth = 5.2;
      ctx.beginPath(); ctx.moveTo(rx, ry); ctx.bezierCurveTo(c1x, c1y, c2x, c2y, ex, ey); ctx.stroke();
      ctx.fillStyle = c.mane;
      const ta = Math.atan2(ey - c2y, ex - c2x);
      ctx.beginPath(); ctx.ellipse(ex + Math.cos(ta) * 4, ey + Math.sin(ta) * 5, 5.2, 10, ta - Math.PI / 2, 0, TAU); ctx.fill();
    }

    drawHead(ctx, t, drop) {
      const P = this.pose, c = this.css, male = this.male, up = P.headUp, dr = P.drink, mouth = P.mouth, lie = P.lie;
      // neck joint -> head centre
      const hx = (male ? 88 : 80) + dr * 14 - lie * 2 + (up < 0 ? up * 6 : 0), hy = -78 + drop * 0.92 - up * (male ? 15 : 11) + dr * 44 + (up < 0 ? -up * 2 : 0);
      const pitch = -up * 0.22 + dr * 0.95;
      // neck (lioness) / mane (lion)
      if (male) {
        const mx = 70 + dr * 8, my = -68 + drop * 0.9 - up * 7 + dr * 20, R = 35;
        this.maneShape(ctx, mx, my, R + 4, c.mane, t);
        this.maneShape(ctx, mx + 2, my - 1, R - 2, c.maneM, t + 1.3);
        ctx.fillStyle = c.maneL; ctx.globalAlpha = 0.8;
        ctx.beginPath(); ctx.ellipse(mx + 6, my - 17, 19, 7, -0.25, 0, TAU); ctx.ellipse(mx - 10, my - 8, 12, 6, -0.5, 0, TAU); ctx.fill(); ctx.globalAlpha = 1;
        ctx.fillStyle = c.mane; ctx.beginPath(); ctx.ellipse(56, -48 + drop, 25, 17, 0.2, 0, TAU); ctx.fill();   // chest ruff
        ctx.fillStyle = c.maneM; ctx.beginPath(); ctx.ellipse(58, -52 + drop, 19, 11, 0.2, 0, TAU); ctx.fill();
      } else {
        ctx.fillStyle = c.coat; limb(ctx, 44, -72 + drop, hx - 3, hy + 4, 46, 33);
      }
      ctx.save();
      ctx.translate(hx, hy); ctx.rotate(pitch);
      const hs = male ? 1.06 : 0.96; ctx.scale(hs, hs);
      // ears
      ctx.fillStyle = male ? c.mane : c.dark; ctx.beginPath(); ctx.ellipse(-8, -15, 6.8, 7.2, -0.2, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(230,170,150,0.7)'; ctx.beginPath(); ctx.ellipse(-7.4, -14.6, 3.2, 3.8, -0.2, 0, TAU); ctx.fill();
      // skull
      ctx.fillStyle = c.coat; ctx.beginPath(); ctx.ellipse(0, 0, 19.5, 16.5, 0, 0, TAU); ctx.fill();
      // forehead shade
      ctx.fillStyle = 'rgba(110,64,20,0.16)'; ctx.beginPath(); ctx.ellipse(-2, -7, 14, 6, 0, 0, TAU); ctx.fill();
      // lower jaw (opens for the roar / drinking)
      const jaw = mouth * 0.62 + dr * 0.1;
      ctx.save(); ctx.translate(7, 8); ctx.rotate(jaw);
      ctx.fillStyle = '#7a2a22'; ctx.beginPath(); ctx.ellipse(8, 2, 11, 5.2, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = c.belly; ctx.beginPath(); ctx.ellipse(8, 3, 10, 4.2, 0, 0, TAU); ctx.fill();
      if (mouth > 0.3) { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(10, -1); ctx.lineTo(12, 3.5); ctx.lineTo(14, -1); ctx.moveTo(16, -1); ctx.lineTo(17.5, 2.6); ctx.lineTo(19, -1); ctx.fill(); }
      if (dr > 0.7) { ctx.fillStyle = '#e8828a'; const lap = (Math.sin(t * 12) * 0.5 + 0.5) * 6; ctx.beginPath(); ctx.ellipse(16 + lap * 0.5, 4, 4 + lap * 0.4, 1.7, 0, 0, TAU); ctx.fill(); }
      ctx.restore();
      // muzzle
      ctx.fillStyle = c.belly; ctx.beginPath(); ctx.ellipse(15, 4, 13.5, 9.5, 0.08, 0, TAU); ctx.fill();
      ctx.fillStyle = c.coat; ctx.beginPath(); ctx.ellipse(13, -2, 10, 5.5, 0.15, 0, TAU); ctx.fill();
      // nose
      ctx.fillStyle = '#3a2622'; ctx.beginPath(); ctx.moveTo(23.5, -3.2); ctx.quadraticCurveTo(29, -3, 28.2, 0.8); ctx.quadraticCurveTo(26, 3.4, 23.5, 1.2); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(25, -2.6, 1.8, 0.9);
      // mouth line + whisker dots
      if (mouth < 0.2) { ctx.strokeStyle = 'rgba(50,28,20,0.7)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(25.5, 2); ctx.quadraticCurveTo(21, 8.5, 11, 8.4); ctx.stroke(); }
      ctx.fillStyle = 'rgba(60,34,22,0.55)'; ctx.fillRect(18, 2.6, 0.9, 0.9); ctx.fillRect(21, 3.4, 0.9, 0.9); ctx.fillRect(16, 4.4, 0.9, 0.9);
      // eye
      const eyeOpen = this.blink > 0 || P.lie > 0.8 && Math.sin(t * 0.7 + this.seed) > 0.55 ? 0.25 : 1;
      ctx.fillStyle = '#2a1a12'; ctx.beginPath(); ctx.ellipse(7, -4.8, 3.9, 2.6 * eyeOpen, 0.12, 0, TAU); ctx.fill();
      if (eyeOpen > 0.5) { ctx.fillStyle = '#e0a82a'; ctx.beginPath(); ctx.ellipse(7.6, -4.8, 2.1, 1.9, 0, 0, TAU); ctx.fill(); ctx.fillStyle = '#1a0e08'; ctx.beginPath(); ctx.arc(7.9, -4.8, 1, 0, TAU); ctx.fill(); ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fillRect(7.2, -5.8, 0.9, 0.9); }
      ctx.strokeStyle = 'rgba(48,28,16,0.8)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(1.5, -8.2); ctx.quadraticCurveTo(7, -10, 13, -7.2); ctx.stroke();
      ctx.strokeStyle = 'rgba(48,28,16,0.45)'; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(9, -2); ctx.quadraticCurveTo(10, 3, 12, 6); ctx.stroke();   // tear line
      ctx.restore();
    }

    /** shaggy mane silhouette: a circle with pointed locks that sway in the wind */
    maneShape(ctx, cx, cy, R, color, t) {
      const n = this.maneSpikes.length, sw = this.app.weather.env.wind * 2 + 0.6;
      ctx.fillStyle = color; ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const a0 = i / n * TAU, a1 = (i + 0.5) / n * TAU, a2 = (i + 1) / n * TAU, k = this.maneSpikes[i];
        const sx = cx + Math.cos(a0) * R * 0.86, sy = cy + Math.sin(a0) * R * 0.86;
        const ox = cx + Math.cos(a1) * R * k * 1.14 + Math.sin(t * 2 + i) * sw * 0.6, oy = cy + Math.sin(a1) * R * k * 1.1 + Math.cos(t * 1.7 + i) * sw * 0.5;
        const ex = cx + Math.cos(a2) * R * 0.86, ey = cy + Math.sin(a2) * R * 0.86;
        if (i === 0) ctx.moveTo(sx, sy);
        ctx.quadraticCurveTo(ox, oy, ex, ey);
      }
      ctx.closePath(); ctx.fill();
    }

    iconAnchor(out) {
      const w = this.app.world, P = this.pose, lie = P.lie;
      out.x = this.x + w.shiftAt(this.d) + 86 * this.scale;
      out.y = w.groundY(this.d) - (118 - lie * 34 - P.drink * 40) * this.scale - 12;
      return out;
    }
  }

  Lion.SPECIES = 'lion';
  SV.Lion = Lion;
})(window.SV = window.SV || {});
