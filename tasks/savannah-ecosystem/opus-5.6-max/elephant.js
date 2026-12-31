'use strict';
/* ==========================================================================
 * elephant.js — 非洲象（Loxodonta africana）
 *   習性：母系家族成群緩步移動；到水塘邊以象鼻吸水再送入口中；天熱時搧耳散熱；
 *         乾季噴沙、濕季噴水、雪天揚雪；遇雷暴時成象靠攏，把幼象護在中間。
 *   狀態：walk / drink（喝水）/ trumpet（抬鼻）/ bathe（噴灑）/ flee（快步離開）
 *
 *   真實的大象不會奔馳：再快也維持同一種落腳順序，所以步態參數中
 *   walk 與 run 的相位相同，只提高步頻與步幅。
 * ========================================================================== */
(() => {
  const { TAU, lerp, spring, mod, rand, css, hex, mixRGB } = SV;
  const { limb, ik, gait, Torso, Chain, innerRim, dot } = SV.rig;

  const F = { x: 0, y: 0, k: 0, down: true };
  const J = { jx: 0, jy: 0, ex: 0, ey: 0 };

  const ADULT = {
    hip: [-42, -72],
    sho: [30, -72],
    outline: [
      [-67, -90], [-57, -107], [-35, -113.5], [-8, -109], [16, -114], [37, -121], [55, -113],
      [60, -88], [52, -60], [28, -43], [-4, -36.5], [-32, -42], [-56, -54], [-70, -72],
    ],
    front: { x: 35, root: [2, 5], len: [31, 28], r: [18.5, 13, 10.8, 11.4] },
    hind: { x: -47, root: [-3, 3], len: [32, 29], r: [22, 14.4, 10.4, 11] },
    head: [36, -32],
    headScale: 1,
    trunk: [97, 11.6, 4.1],
    tusk: true,
    skull: [[5, -1, 32], [-28, 4, 38], [50, 26, 4]], // 頭骨、耳朵、象牙尖端
    height: 136,
  };
  // 幼象：腿短、頭大、沒有象牙、頭頂有稀疏胎毛
  const CALF = {
    ...ADULT,
    outline: ADULT.outline.map(([x, y]) => [x * 0.94, y * 0.98 + (y > -60 ? 3 : 0)]),
    head: [34, -28],
    headScale: 1.24,
    trunk: [80, 10.4, 4.4],
    tusk: false,
    skull: ADULT.skull.slice(0, 2),
  };

  const TRUNK_ROOT = [22, 9]; // 象鼻根部在頭部座標中的位置
  // 象鼻姿勢：由根部到末端每一節的絕對角度（0 = 朝前、π/2 = 朝下、負值 = 朝上）
  const TRUNK = {
    hang: [1.1, 1.3, 1.42, 1.52, 1.6, 1.66, 1.68, 1.5, 1.0, 0.35],
    dip: [0.85, 1.05, 1.25, 1.42, 1.55, 1.68, 1.82, 2.0, 2.25, 2.55],
    mouth: [1.25, 1.45, 1.65, 1.95, 2.5, 3.3, 4.1, 4.7, 5.1, 5.4],
    raise: [0.6, 0.2, -0.25, -0.7, -1.1, -1.35, -1.4, -1.2, -0.8, -0.3],
    over: [0.2, -0.4, -1.0, -1.55, -2.0, -2.4, -2.7, -2.9, -3.0, -3.1],
    sniff: [1.0, 0.8, 0.6, 0.45, 0.3, 0.2, 0.1, 0, -0.1, -0.3],
  };

  const GAIT = { runFrom: 30, runTo: 62, duty: [0.7, 0.56], stride: [36, 60], lift: [7, 13], shadow: 66 };

  const moodFor = (env, t) => {
    if (env.storm > 0.45 + t * 0.6) return 'nervous';
    if (env.cold > 0.35 + t) return 'cold';
    if (env.rain > 0.2 + t) return 'happy';
    return env.heat > 0.6 + t ? 'hot' : 'calm';
  };

  const STATES = {
    walk: {
      enter(a) {
        a.setPose();
        a.trunkTo = 'hang';
      },
      update(a, dt, env) {
        a.follow(dt, env);
        if (a.fear > 0.3) return a.fsm.go('flee');
        a.want.ears = env.storm > 0.45 ? 1 : 0;
        a.trunkTo = env.storm > 0.45 ? 'sniff' : 'hang';
        a.want.bow = env.rain > 0.7 || env.cold > 0.4 ? 0.5 : 0;
        a.feel(moodFor(env, a.temper));
        const h = a.herd;
        if (h.mode === 'drink') {
          const gap = Math.abs(h.x + a.slot.dx * h.spread - a.x);
          if (gap < 14 && a.v < 8) a.fsm.go('drink');
          return;
        }
        a.nextAct -= dt * h.profile.act;
        if (a.nextAct < 0 && a.onStage(0.02, 0.9)) {
          a.nextAct = rand(7, 16);
          a.fsm.go(Math.random() < h.profile.play ? 'bathe' : 'trumpet');
        }
      },
    },

    drink: {
      enter(a) {
        a.setPose({ bow: 1 });
        a.sip = rand(0, 1.2);
        a.feel('drink', 3);
        if (!a.young) a.world.bus.emit('note', { zh: `大象 ${a.name} 在水塘邊汲水`, key: 'drink' });
      },
      update(a, dt, env) {
        a.wantV = 0;
        if (a.fear > 0.25) return a.fsm.go('flee');
        if (a.herd.mode !== 'drink' && a.sip > 5.2) return a.fsm.go('walk');
        // 一次汲水：垂鼻入水 → 吸水 → 捲到口中 → 放下
        a.sip += dt;
        if (a.sip > 6) a.sip = 0;
        const t = a.sip;
        a.trunkTo = t < 3 ? 'dip' : t < 5 ? 'mouth' : 'hang';
        a.want.bow = t < 3 ? 1 : 0.25;
        a.want.ears = 0;
        if (t > 1.1 && t < 2.9) a.world.onSip(a, dt, 'dip');
        if (t > 3.6 && t < 4.7) a.world.onSip(a, dt, 'drip');
      },
    },

    trumpet: {
      enter(a) {
        a.setPose({ ears: 1, lift: 1 });
        a.trunkTo = 'raise';
        a.feel(a.world.env.storm > 0.5 ? 'nervous' : 'proud', 2.4);
        if (!a.young) a.world.bus.emit('note', { zh: `大象 ${a.name} 高舉象鼻，嗅聞風中的氣味`, key: 'trunk' });
      },
      update(a, dt, env, t) {
        a.follow(dt, env, 0.9);
        if (t > 2.7 || a.fear > 0.3) a.fsm.go('walk');
      },
    },

    bathe: {
      enter(a) {
        a.setPose({ bow: 0.7 });
        a.trunkTo = 'dip';
        a.feel('playful', 2.8);
      },
      update(a, dt, env, t) {
        a.follow(dt, env, 0.7);
        if (t > 1.1) {
          a.trunkTo = 'over';
          a.want.bow = 0;
          a.want.lift = 0.5;
        }
        if (t > 1.75 && t < 3.1) a.world.onSpray(a, dt);
        if (t > 3.6 || a.fear > 0.3) a.fsm.go('walk');
      },
    },

    flee: {
      enter(a) {
        a.setPose({ ears: 1, lift: 0.6 });
        a.trunkTo = 'sniff';
        a.feel('scared', 2.4);
      },
      update(a, dt, env, t) {
        a.follow(dt, env);
        if (t > 1 && a.fear < 0.16) a.fsm.go('walk');
      },
    },
  };

  class Elephant extends SV.Animal {
    constructor(spec, world) {
      super(spec, world);
      this.species = 'elephant';
      this.label = { zh: spec.young ? '幼象' : '非洲象', latin: 'Loxodonta africana' };
      const A = (this.A = spec.young ? CALF : ADULT);
      this.height = A.height;
      this.gaitSpec = GAIT;
      this.accel = 1.1;
      this.torso = new Torso(A.hip, A.sho, A.outline);
      this.trunk = new Chain(11, A.trunk[0], A.trunk[1], A.trunk[2]);
      this.trunk.ang.set(TRUNK.hang);
      this.joints = TRUNK.hang.map((x) => ({ x, v: 0 })); // 象鼻各節的角度與角速度
      this.trunkTo = 'hang';
      this.tail = new Chain(7, 46, 3, 1.4);

      const leg = (front, near, walk) => ({
        front, near, walk, gallop: walk,
        x0: front ? A.front.x : A.hind.x,
        xs: new Float32Array(4), ys: new Float32Array(4), rs: new Float32Array(front ? A.front.r : A.hind.r),
        fx: 0, fy: 0, toe: 0,
      });
      this.legs = [leg(false, false, 0.5), leg(true, false, 0.75), leg(false, true, 0), leg(true, true, 0.25)];
      // pad 補足節點以外的部分：尾端硬毛、腳掌
      this.hull = [
        { xs: this.torso.xs, ys: this.torso.ys, pad: 2 },
        { xs: this.tail.xs, ys: this.tail.ys, rs: this.tail.rs, pad: 11 },
        ...this.legs.map((L) => ({ xs: L.xs, ys: L.ys, rs: L.rs, pad: 5 })),
      ];
      this.skull = A.skull;

      this.pose = { bow: 0, ears: 0, lift: 0 };
      this.want = { ...this.pose };
      this.rates = { bow: 2.4, ears: 4, lift: 3 };
      this.head = { x: 0, y: 0, a: 0 };
      this.flapPhase = rand(0, TAU);
      this.flap = 0;
      this.initStates(STATES, 'walk');
    }

    updatePose(dt, env) {
      this.easePose(dt);
      const { A, pose, moving, phase, time, run } = this;
      const cyc = phase * TAU;
      const bob = Math.sin(cyc * 2) * (0.9 + run * 1.2) * moving;
      const sway = Math.sin(cyc) * 1.1 * moving;
      const breath = Math.sin(time * 1.2) * 0.5;
      const hx = A.hip[0];
      const hy = A.hip[1] + bob;
      const sx = A.sho[0];
      const sy = A.sho[1] - bob * 0.8;
      this.hx = hx;
      this.hy = hy;
      this.shx = sx;
      this.shy = sy;
      this.torso.pose(hx, hy, sx, sy, breath * 0.5, 1 + breath * 0.006);

      const lift = lerp(GAIT.lift[0], GAIT.lift[1], run) * moving;
      for (const L of this.legs) {
        const S = L.front ? A.front : A.hind;
        gait(mod(phase + L.walk, 1), this.duty, this.stride * moving, lift, F);
        const far = L.near ? 0 : 1;
        const rx = (L.front ? sx : hx) + S.root[0] + far * 7;
        const ry = (L.front ? sy : hy) + S.root[1];
        const fx = S.x + far * 9 + F.x;
        const fy = F.y - far * 3.4;
        // 柱狀腿：站立時幾乎打直，抬腳時關節前屈、腳掌微垂
        L.toe = F.down ? 0 : Math.sin(Math.PI * F.k) * 0.42 * moving;
        ik(rx, ry, fx - Math.sin(L.toe) * 9, fy - 11, S.len[0], S.len[1], 1, J);
        L.xs[0] = rx;
        L.ys[0] = ry;
        L.xs[1] = J.jx;
        L.ys[1] = J.jy;
        L.xs[2] = lerp(J.jx, J.ex, 0.72);
        L.ys[2] = lerp(J.jy, J.ey, 0.72);
        L.xs[3] = J.ex;
        L.ys[3] = J.ey;
        L.fx = fx;
        L.fy = fy;
      }

      // 頭：隨步伐點頭；喝水時低頭，抬鼻時揚首
      this.head.x = sx + A.head[0] + sway * 0.5;
      this.head.y = sy + A.head[1] + Math.sin(cyc * 2 + 1) * 1.5 * moving + pose.bow * 7 - pose.lift * 4;
      this.head.a = pose.bow * 0.13 - pose.lift * 0.2 + Math.sin(time * 0.6) * 0.02 + sway * 0.012;

      // 象鼻：每一節都是一個彈簧，末端較軟、反應較慢 → 有重量的甩動感
      // 在畫面外一律垂下：前伸的象鼻很長，否則會比身體早一步突然出現在左緣
      const goal = TRUNK[this.visible ? this.trunkTo : 'hang'];
      const T = this.trunk;
      for (let i = 0; i < 10; i++) {
        const k = i / 9;
        let a = goal[i] + Math.sin(time * 1.5 - k * 2.4) * 0.1 * k;
        if (this.trunkTo === 'hang') a += Math.sin(cyc - k * 1.6) * 0.16 * k * moving + pose.bow * 0.1;
        if (this.trunkTo === 'dip') a += Math.sin(time * 3.2) * 0.05 * k;
        T.ang[i] = spring(this.joints[i], a, 8 - k * 3, dt);
      }
      T.solve(0, 0);

      // 搧耳：天越熱越頻繁（散熱），警戒時張開耳朵示威
      this.flapPhase += dt * lerp(1.5, 5.2, env.heat) * (1 - pose.ears * 0.6);
      const beat = Math.pow(Math.max(0, Math.sin(this.flapPhase)), 1.4);
      this.flap = lerp(beat * lerp(0.35, 1, env.heat), 0, pose.ears);

      const tl = this.tail;
      for (let i = 0; i < tl.n; i++) {
        const k = i / (tl.n - 1);
        tl.ang[i] = lerp(1.95 - k * 0.35, 2.9, run * 0.7) + Math.sin(time * 1.9 - k * 1.8) * 0.3 * k;
      }
      tl.solve(hx - 24, hy - 19);
    }

    /** 象鼻接在頭上，節點以頭部座標記錄 */
    measureHead() {
      super.measureHead();
      const T = this.trunk;
      for (let i = 0; i < T.n; i++) this.growHead(T.xs[i] + TRUNK_ROOT[0], T.ys[i] + TRUNK_ROOT[1], T.rs[i] + 2);
    }

    /** 象鼻末端的畫面座標（噴水、滴水的發射點） */
    trunkTip(out) {
      const T = this.trunk;
      const hs = this.A.headScale;
      const x = (T.xs[10] + TRUNK_ROOT[0]) * hs;
      const y = (T.ys[10] + TRUNK_ROOT[1]) * hs;
      const c = Math.cos(this.head.a);
      const s = Math.sin(this.head.a);
      out.x = this.sx + (this.head.x + x * c - y * s) * this.s;
      out.y = this.sy + (this.head.y + x * s + y * c) * this.s;
      return out;
    }

    palette(ctx, env) {
      if (this.palKey === env.coatKey) return this.pal;
      this.palKey = env.coatKey;
      const wet = 1 - env.wet * 0.24;
      // 乾季身上覆著紅土，偏暖褐；濕季洗淨後偏冷灰
      const k = (dusty, clean) => css(mixRGB([0, 0, 0], mixRGB(hex(dusty), hex(clean), Math.max(env.seasonBlend, env.wet * 0.7)), wet));
      const g = ctx.createLinearGradient(0, -120, 0, 0);
      g.addColorStop(0, k('#b9a08a', '#a7a3a4'));
      g.addColorStop(0.42, k('#94806d', '#827e81'));
      g.addColorStop(0.7, k('#756354', '#666267'));
      g.addColorStop(1, k('#6b594a', '#5c585d'));
      const ear = ctx.createLinearGradient(-46, -20, 0, 20);
      ear.addColorStop(0, k('#8b7563', '#7a7579'));
      ear.addColorStop(1, k('#a78f7b', '#96919a'));
      const head = ctx.createLinearGradient(0, -28, 0, 26);
      head.addColorStop(0, k('#bca48e', '#aaa6a8'));
      head.addColorStop(1, k('#8d7967', '#7d797d'));
      const trunk = ctx.createLinearGradient(-10, 0, 16, 0);
      trunk.addColorStop(0, k('#846f5e', '#736f74'));
      trunk.addColorStop(1, k('#b19a85', '#a09ca0'));
      this.pal = {
        coat: g, ear, head, trunk,
        far: k('#57483c', '#4b484e'),
        nail: k('#cdb9a2', '#c4bdbb'),
        line: 'rgba(48,36,28,.3)',
      };
      return this.pal;
    }

    legPath(ctx, L) {
      limb(ctx, L.xs, L.ys, L.rs, 4);
      // 平底腳掌
      const c = Math.cos(L.toe);
      const s = Math.sin(L.toe);
      const w = L.front ? 12.4 : 12;
      const px = (x, y) => L.fx + x * c - y * s;
      const py = (x, y) => L.fy + x * s + y * c;
      ctx.moveTo(px(-w + 1, -13), py(-w + 1, -13));
      ctx.quadraticCurveTo(px(-w - 1.6, -4), py(-w - 1.6, -4), px(-w - 0.4, -1.2), py(-w - 0.4, -1.2));
      ctx.quadraticCurveTo(px(-w, 0.4), py(-w, 0.4), px(-w + 3, 0.4), py(-w + 3, 0.4));
      ctx.lineTo(px(w - 1, 0.4), py(w - 1, 0.4));
      ctx.quadraticCurveTo(px(w + 3.4, 0.2), py(w + 3.4, 0.2), px(w + 2.4, -4), py(w + 2.4, -4));
      ctx.lineTo(px(w - 1.4, -13), py(w - 1.4, -13));
      ctx.closePath();
    }

    nails(ctx, L) {
      const c = Math.cos(L.toe);
      const s = Math.sin(L.toe);
      for (let i = 0; i < 3; i++) {
        const x = 3.4 + i * 4.7;
        const y = -2.5 - i * 0.35;
        ctx.moveTo(L.fx + (x + 2.2) * c - y * s, L.fy + (x + 2.2) * s + y * c);
        ctx.ellipse(L.fx + x * c - y * s, L.fy + x * s + y * c, 2.1 - i * 0.25, 2.5, L.toe, 0, TAU);
      }
    }

    paint(ctx, env) {
      const c = this.palette(ctx, env);
      const A = this.A;
      const [hindFar, foreFar, hindNear, foreNear] = this.legs;

      ctx.fillStyle = c.far;
      ctx.beginPath();
      this.legPath(ctx, hindFar);
      this.legPath(ctx, foreFar);
      ctx.fill();

      // 尾巴與末端硬毛
      const t = this.tail;
      ctx.beginPath();
      t.path(ctx);
      ctx.fill();
      ctx.strokeStyle = '#2b211a';
      ctx.lineWidth = 1.1;
      ctx.lineCap = 'round';
      ctx.beginPath();
      const e = t.n - 1;
      for (let i = -2; i <= 2; i++) {
        ctx.moveTo(t.xs[e], t.ys[e] - 2);
        ctx.quadraticCurveTo(t.xs[e] + i * 0.8, t.ys[e] + 5, t.xs[e] + i * 1.7 - 1, t.ys[e] + 11);
      }
      ctx.stroke();

      ctx.fillStyle = c.coat;
      ctx.beginPath();
      this.torso.path(ctx);
      ctx.fill();
      const trace = (g) => this.torso.path(g);
      if (env.lightA > 0.05) innerRim(ctx, trace, -env.lightX * 1.2, 2, 3.2, env.rim(0.42));
      if (env.frost > 0.05) innerRim(ctx, trace, 0, 3, 7, env.snowRim(0.85));

      ctx.fillStyle = c.coat;
      ctx.beginPath();
      this.legPath(ctx, hindNear);
      ctx.fill();
      ctx.beginPath();
      this.legPath(ctx, foreNear);
      ctx.fill();

      if (this.detail > 0.42) {
        ctx.fillStyle = c.nail;
        ctx.beginPath();
        this.nails(ctx, hindNear);
        this.nails(ctx, foreNear);
        ctx.fill();
        // 皮膚皺褶
        ctx.strokeStyle = c.line;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(-26, -88);
        ctx.quadraticCurveTo(-17, -70, -25, -49);
        ctx.moveTo(-60, -84);
        ctx.quadraticCurveTo(-52, -76, -56, -62);
        ctx.moveTo(8, -96);
        ctx.quadraticCurveTo(14, -78, 8, -56);
        ctx.moveTo(-6, -92);
        ctx.quadraticCurveTo(-1, -76, -6, -58);
        for (const L of [hindNear, foreNear]) {
          const jx = L.xs[1];
          const jy = L.ys[1];
          for (let i = 0; i < 3; i++) {
            ctx.moveTo(jx - 8 + i, jy - 3 + i * 5);
            ctx.quadraticCurveTo(jx + 1, jy + 0.5 + i * 5, jx + 10 - i, jy - 4 + i * 5);
          }
        }
        ctx.stroke();
      }

      ctx.save();
      ctx.translate(this.head.x, this.head.y);
      ctx.rotate(this.head.a);
      ctx.scale(A.headScale, A.headScale);
      this.paintHead(ctx, c, env);
      ctx.restore();
      if (this.rider && this.detail > 0.3) this.rider.paint(ctx);
    }

    tuskPath(ctx, dx, dy) {
      ctx.beginPath();
      ctx.moveTo(12 + dx, 13 + dy);
      ctx.quadraticCurveTo(20 + dx, 33 + dy, 48 + dx, 27 + dy);
      ctx.quadraticCurveTo(28 + dx, 28 + dy, 20.5 + dx, 11 + dy);
      ctx.closePath();
    }

    paintHead(ctx, c, env) {
      const { A, pose } = this;
      if (A.tusk) {
        ctx.fillStyle = '#c9b491';
        this.tuskPath(ctx, 4, -2);
        ctx.fill();
      }

      // 下唇
      ctx.fillStyle = c.far;
      ctx.beginPath();
      ctx.ellipse(8, 21, 9, 6, 0.35, 0, TAU);
      ctx.fill();

      // 象鼻
      ctx.save();
      ctx.translate(TRUNK_ROOT[0], TRUNK_ROOT[1]);
      ctx.fillStyle = c.trunk;
      ctx.beginPath();
      this.trunk.path(ctx);
      ctx.fill();
      if (this.detail > 0.42) {
        // 環狀皺紋
        const T = this.trunk;
        ctx.strokeStyle = c.line;
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        for (let i = 1; i < 10; i++) {
          for (let j = 0; j < 2; j++) {
            const k = j * 0.5;
            const x = lerp(T.xs[i], T.xs[i + 1], k);
            const y = lerp(T.ys[i], T.ys[i + 1], k);
            const r = T.rs[i] * 0.86;
            const nx = -Math.sin(T.ang[i]);
            const ny = Math.cos(T.ang[i]);
            ctx.moveTo(x - nx * r, y - ny * r);
            ctx.quadraticCurveTo(x + Math.cos(T.ang[i]) * 1.8, y + Math.sin(T.ang[i]) * 1.8, x + nx * r * 0.3, y + ny * r * 0.3);
          }
        }
        ctx.stroke();
      }
      ctx.restore();

      // 頭骨：高聳的雙圓額頂，往下接象鼻根部
      const skull = (g) => {
        g.moveTo(-20, 6);
        g.bezierCurveTo(-24, -10, -16, -24, -3, -26.5);
        g.bezierCurveTo(8, -28.5, 18, -23, 22.5, -12);
        g.bezierCurveTo(27, -4, 34, 2, 33.4, 11);
        g.bezierCurveTo(31, 20, 20, 22, 13, 21);
        g.bezierCurveTo(2, 26, -12, 20, -20, 6);
        g.closePath();
      };
      ctx.fillStyle = c.head;
      ctx.beginPath();
      skull(ctx);
      ctx.fill();
      if (env.lightA > 0.05) innerRim(ctx, skull, -env.lightX * 1.6, 1.8, 2.8, env.rim(0.5));
      if (env.frost > 0.05) innerRim(ctx, skull, 0, 2.4, 5, env.snowRim(0.8));
      ctx.fillStyle = 'rgba(48,36,28,.16)';
      ctx.beginPath();
      ctx.ellipse(6, 6, 8, 9.5, 0.4, 0, TAU);
      ctx.fill();

      if (this.young && this.detail > 0.5) {
        ctx.strokeStyle = 'rgba(70,52,40,.7)';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        for (let i = 0; i < 9; i++) {
          const x = -12 + i * 3.2;
          const y = -24.5 - Math.sin((i / 8) * Math.PI) * 2.6;
          ctx.moveTo(x, y + 1);
          ctx.lineTo(x - 1.4 + Math.sin(this.time * 2 + i) * 0.5, y - 5);
        }
        ctx.stroke();
      }

      if (A.tusk) {
        const g = ctx.createLinearGradient(12, 14, 46, 28);
        g.addColorStop(0, '#cbb592');
        g.addColorStop(0.35, '#f1e5ca');
        g.addColorStop(1, '#fffaf0');
        ctx.fillStyle = g;
        this.tuskPath(ctx, 0, 0);
        ctx.fill();
      }

      // 眼睛與睫毛
      const ex = 13;
      const ey = -3.4;
      ctx.fillStyle = 'rgba(48,36,28,.34)';
      ctx.beginPath();
      ctx.ellipse(ex, ey, 5, 3.6, 0.2, 0, TAU);
      ctx.fill();
      if (this.blink) {
        ctx.strokeStyle = '#1f1611';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(ex - 3, ey);
        ctx.quadraticCurveTo(ex, ey + 1.8, ex + 3, ey + 0.4);
        ctx.stroke();
      } else {
        ctx.fillStyle = '#1f1410';
        ctx.beginPath();
        ctx.ellipse(ex, ey, 2.6, 2.2, 0.15, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#8a5a30';
        ctx.beginPath();
        dot(ctx, ex + 0.4, ey, 1.3);
        ctx.fill();
        ctx.fillStyle = '#120b07';
        ctx.beginPath();
        dot(ctx, ex + 0.5, ey, 0.75);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        dot(ctx, ex + 1, ey - 0.8, 0.55);
        ctx.fill();
      }

      // 耳朵：形似非洲大陸；以水平壓縮模擬前後搧動
      const open = 1 - this.flap * 0.42 + pose.ears * 0.1;
      ctx.save();
      ctx.translate(-3, -12);
      ctx.rotate(-0.04 - pose.ears * 0.1 + this.flap * 0.1);
      ctx.scale(open, 1 + pose.ears * 0.05);
      const earPath = (g) => {
        g.moveTo(2, -9);
        g.bezierCurveTo(-10, -20, -30, -18, -41, -8);
        g.bezierCurveTo(-49, 1, -45, 16, -39, 24);
        g.bezierCurveTo(-35, 34, -29, 44, -21, 48);
        g.bezierCurveTo(-13, 44, -10, 32, -4, 25);
        g.bezierCurveTo(4, 16, 7, 2, 2, -9);
        g.closePath();
      };
      ctx.fillStyle = 'rgba(40,28,20,.22)';
      ctx.save();
      ctx.translate(2.4, 3);
      ctx.beginPath();
      earPath(ctx);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = c.ear;
      ctx.beginPath();
      earPath(ctx);
      ctx.fill();
      if (env.lightA > 0.05) innerRim(ctx, earPath, -env.lightX * 1.4, 1.6, 2.2, env.rim(0.4));
      if (this.detail > 0.42) {
        ctx.strokeStyle = c.line;
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(-1, -2);
        ctx.quadraticCurveTo(-16, -7, -33, -3);
        ctx.moveTo(-1, 2);
        ctx.quadraticCurveTo(-16, 5, -35, 13);
        ctx.moveTo(-2, 8);
        ctx.quadraticCurveTo(-13, 17, -25, 33);
        ctx.moveTo(-14, -8);
        ctx.quadraticCurveTo(-22, -11, -31, -9);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  SV.Elephant = Elephant;
})();
