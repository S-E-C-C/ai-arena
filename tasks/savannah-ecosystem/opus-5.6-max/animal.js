'use strict';
/* ==========================================================================
 * animal.js — 所有動物的共同基底 Animal，以及貓科共用骨架 Felid
 *
 *   Animal   位置 / 速度 / 透視 / 心情 / 邊界框 / 狀態機
 *   Felid    獅與豹共用的骨架：四足步態、IK、脊椎彎曲、趴臥與跳躍姿勢
 *
 * 座標約定：動物一律面向右方（+x）；本地座標原點在腹部正下方的地面，y 向上為負。
 * ========================================================================== */
(() => {
  const { TAU, clamp, lerp, damp, smooth, mod, wrap, rand, StateMachine } = SV;
  const { limb, ik, gait, Torso, Chain } = SV.rig;

  const F = { x: 0, y: 0, k: 0, down: true };
  const J = { jx: 0, jy: 0, ex: 0, ey: 0 };

  /** 邊界框累加器：逐一納入本地座標中的圓，旋轉與縮放後擴大範圍（見 Animal.measure） */
  const R = { x0: 0, x1: 0, y0: 0, y1: 0, s: 1, cos: 1, sin: 0 };
  const grow = (x, y, r) => {
    const px = x * R.cos - y * R.sin;
    const py = x * R.sin + y * R.cos;
    const pr = r * R.s;
    R.x0 = Math.min(R.x0, px - pr);
    R.x1 = Math.max(R.x1, px + pr);
    R.y0 = Math.min(R.y0, py - pr);
    R.y1 = Math.max(R.y1, py + pr);
  };

  // ======================================================================
  // Animal
  // ======================================================================
  class Animal {
    /**
     * @param {object} spec  { name, sex, size, young }
     * @param {object} world 共用服務：view / bus / particles / scenery
     */
    constructor(spec, world) {
      this.name = spec.name;
      this.sex = spec.sex || 'f';
      this.size = spec.size || 1;
      this.young = !!spec.young;
      this.world = world;

      // x 是「旅程座標」：只增不減，畫面位置再由 x 取餘數得到（見 place()）。
      // 切換天氣或季節只會改變速度與目標，不會碰 x，因此不會瞬移或重置。
      this.x = 0;
      this.z = 0.5;
      this.wantZ = 0.5;
      this.v = 0;
      this.wantV = 0;
      this.accel = 1.6;
      this.effort = 0; // 爬樹時的虛擬速度：身體不前進，但四肢仍照步態運動

      this.elev = 0; // 離地高度（世界單位；爬樹、跳躍）
      this.tilt = 0; // 整體旋轉（爬樹時約 -90°）
      this.sx = 0;
      this.sy = 0;
      this.s = 1;

      this.time = rand(0, 50);
      // 頻率會改變的動作一律累加相位。若寫成 sin(time × 頻率)，頻率稍有變化就會牽動
      // 累積至今的整段時間，開得越久，動作跳得越厲害
      this.phase = Math.random(); // 步態
      this.breathing = rand(0, TAU);
      this.wagging = rand(0, TAU);
      this.duty = 0.64; // 一個步態週期中，腳掌著地的比例
      this.stride = 36; // 步幅（本地單位）
      this.moving = 0;
      this.run = 0;
      this.fear = 0;
      this.blink = 0;
      this.nextBlink = rand(1, 5);
      this.nextAct = rand(3, 9);
      this.nextBreath = rand(0.5, 2.5);

      this.mood = 'calm';
      this.temper = rand(-0.1, 0.1); // 個體差異：對冷熱風雨的敏感度，讓心情陸續改變而非同時切換
      this.bubble = 0; // 心情圖示的不透明度
      this.bubbleTime = 0;

      this.herd = null;
      this.slot = { dx: 0, dz: 0 };
      this.box = { x0: 0, x1: 0, y0: 0, y1: 0, v: 0 }; // 此刻在畫面上實際佔據的範圍
      this.hull = []; // 身體各部位的骨架節點 { xs, ys, rs, pad }，由子類別登記
      this.skull = []; // 頭部以幾個圓概括：[x, y, 半徑]（頭部座標）
    }

    /** 由子類別在骨架備妥後呼叫 */
    initStates(table, initial) {
      this.fsm = new StateMachine(this, table, initial);
      const first = table[initial];
      if (first.enter) first.enter(this);
    }
    get state() {
      return this.fsm.name;
    }

    // ------------------------------------------------------------ 移動
    /** 朝群體隊形位置前進：落後就加快、超前就放慢；永不倒退 */
    follow(dt, env, factor = 1) {
      const h = this.herd;
      const gap = h.x + this.slot.dx * h.spread - this.x;
      const base = h.v * factor;
      this.wantV = clamp(base + gap * 0.55, h.mode === 'travel' ? h.v * 0.35 : 0, h.pace * 1.7 + 6);
      this.wantZ = h.slotZ(this.slot.dz * lerp(0.75, 1.1, h.spread));
    }

    move(dt, env) {
      const { view } = this.world;
      const up = 1 - smooth(0.08, 0.5, this.pose.lie || 0); // 還沒站起來就不能走
      this.v = damp(this.v, this.wantV * up, this.accel * (1 + this.fear * 1.5), dt);
      if (this.v < 0.02) this.v = 0;
      this.x += this.v * dt;

      // 換線（前後景移動）的速度跟步速成正比，站定或趴臥時就不會側向滑行；
      // 為了閃避而減速時，省下的前進速度會轉成橫移，因此能及時讓開
      const dodge = this.herd.brake < 1 ? this.herd.cruise * 0.7 * up : 0;
      const maxDz = Math.max(this.v, this.effort, dodge) * (0.0018 + this.fear * 0.0014) * dt;
      const dz = clamp((this.wantZ - this.z) * (0.8 + this.fear * 1.2) * dt, -maxDz, maxDz);
      this.z += dz;
      this.place();

      // 步頻取決於「實際走過的距離」（含橫移），再換算成動物自身尺度，腳掌才不會打滑
      const ground = dt > 0 ? Math.hypot(this.v, (dz / dt) * view.laneSpan) : this.v;
      const local = Math.max(ground, this.effort) / this.s;
      const G = this.gaitSpec;
      this.moving = damp(this.moving, smooth(1, 9, local), 7, dt);
      this.run = damp(this.run, smooth(G.runFrom, G.runTo, local), 4.5, dt);
      this.duty = lerp(G.duty[0], G.duty[1], this.run);
      this.stride = lerp(G.stride[0], G.stride[1], this.run) * (1 - 0.25 * (this.pose.crouch || 0));
      const before = this.phase;
      this.phase = mod(before + ((local * this.duty) / (this.stride * lerp(0.4, 1, this.moving))) * dt, 1);
      if (this.moving > 0.4 && this.elev < 2) this.footfalls(before, env);
    }

    /** 旅程座標 → 畫面座標與透視縮放；右側離場後由左側無縫進場 */
    place() {
      const { view, loop, margin } = this.world;
      this.s = view.laneScale(this.z) * this.size;
      this.wrapX = wrap(this.x, margin, loop);
      this.sx = this.wrapX - view.parallax(this.z);
      this.sy = view.laneY(this.z);
    }

    /**
     * 由骨架節點量出「此刻實際畫到的範圍」，寫入 box。
     * 奔跑時揚起的尾巴、高舉的象鼻、從樹枝垂下的前掌都包含在內。閃電安全區與進出場
     * 都依賴這個框；若用固定大小的框，這些部位就會露在保護範圍之外。
     */
    measure() {
      const { box, s } = this;
      R.s = s;
      R.cos = Math.cos(this.tilt) * s;
      R.sin = Math.sin(this.tilt) * s;
      R.x0 = R.y0 = Infinity;
      R.x1 = R.y1 = -Infinity;
      for (const { xs, ys, rs, pad } of this.hull) {
        for (let i = 0; i < xs.length; i++) grow(xs[i], ys[i], rs ? rs[i] + pad : pad);
      }
      this.measureHead();
      const y = this.sy - this.elev;
      box.x0 = this.sx + R.x0;
      box.x1 = this.sx + R.x1;
      box.y0 = y + R.y0;
      box.y1 = y + R.y1;
    }
    measureHead() {
      for (const [x, y, r] of this.skull) this.growHead(x, y, r);
    }
    /** 納入頭部座標中的一個圓 */
    growHead(x, y, r) {
      const { head } = this;
      const k = this.A.headScale;
      const c = Math.cos(head.a) * k;
      const s = Math.sin(head.a) * k;
      grow(head.x + x * c - y * s, head.y + x * s + y * c, r * k);
    }
    get visible() {
      return this.box.x1 > 0 && this.box.x0 < this.world.view.W;
    }

    /** 腳掌著地的瞬間：揚塵、濺水或留下腳印（全部取自物件池） */
    footfalls(before, env) {
      const after = this.phase < before ? this.phase + 1 : this.phase;
      for (const leg of this.legs) {
        const off = lerp(leg.walk, leg.gallop, this.run);
        const n0 = Math.floor(before + off);
        const n1 = Math.floor(after + off);
        if (n1 > n0) {
          const x = this.sx + (leg.x0 + this.stride * 0.5 * this.moving) * this.s;
          this.world.onStep(this, x, this.sy + (leg.near ? 1.5 : -2) * this.s, env);
        }
      }
    }

    // ------------------------------------------------------------ 心情
    feel(mood, seconds = 0) {
      if (mood !== this.mood) {
        this.mood = mood;
        this.bubbleTime = mood === 'calm' ? 0 : seconds || 2.6;
      } else if (seconds && this.bubbleTime < 0.2) {
        this.bubbleTime = seconds;
      }
    }

    // ------------------------------------------------------------ 更新
    update(dt, env) {
      this.time += dt;
      this.fear = damp(this.fear, this.threat || 0, (this.threat || 0) > this.fear ? 4 : 0.6, dt);
      this.fsm.update(dt, env);
      this.move(dt, env);
      this.updatePose(dt, env);
      this.measure();

      this.bubbleTime = Math.max(0, this.bubbleTime - dt);
      this.bubble = damp(this.bubble, this.bubbleTime > 0 ? 1 : 0, 7, dt);

      this.nextBlink -= dt;
      if (this.nextBlink < 0) this.nextBlink = rand(2, 6);
      this.blink = this.nextBlink < 0.13 ? 1 : 0;

      // 低溫時口鼻呼出白霧
      if (env.cold > 0.35) {
        this.nextBreath -= dt;
        if (this.nextBreath < 0) {
          this.nextBreath = rand(1.8, 3.2);
          this.world.onBreath(this);
        }
      }
    }

    /** 設定姿勢目標；沒有列出的參數一律回到 0（站立、放鬆） */
    setPose(target) {
      for (const k in this.want) this.want[k] = (target && target[k]) || 0;
    }

    /** 目前是否位於畫面寬度的 [from, to] 區段內（避免在畫面外浪費演出） */
    onStage(from, to) {
      const { W } = this.world.view;
      return this.wrapX > W * from && this.wrapX < W * to;
    }

    /** 讓每個姿勢參數各自平滑趨近目標值 */
    easePose(dt) {
      const { pose, want, rates } = this;
      for (const k in pose) pose[k] = damp(pose[k], want[k], rates[k] || 4, dt);
    }

    // ------------------------------------------------------------ 繪製
    draw(ctx, env) {
      ctx.save();
      ctx.translate(this.sx, this.sy - this.elev);
      if (this.tilt) ctx.rotate(this.tilt);
      ctx.scale(this.s, this.s);
      this.detail = this.s * this.world.view.px; // 畫面上太小時省略細節
      this.paint(ctx, env);
      ctx.restore();
    }

    /** 地面影子：太陽越低拉得越長，陰天則變淡 */
    drawShadow(ctx, env) {
      const { height } = this;
      const lift = clamp(1 - this.elev / 160, 0.35, 1);
      const len = env.shadowLen * height * 0.5 * this.s;
      const half = this.gaitSpec.shadow * this.s * lift;
      const cx = this.sx + env.shadowDir * len * 0.5;
      ctx.moveTo(cx + half + len * 0.5, this.sy);
      ctx.ellipse(cx, this.sy, half + len * 0.5, (4.2 + height * 0.035) * this.s * lift, 0, 0, TAU);
    }
  }

  // ======================================================================
  // Felid — 獅與豹共用骨架
  // ======================================================================
  class Felid extends Animal {
    constructor(spec, world, anatomy) {
      super(spec, world);
      const A = (this.A = anatomy);
      this.height = A.height;
      this.gaitSpec = A.gait;
      this.torso = new Torso(A.hip, A.sho, A.outline);
      this.tail = new Chain(11, A.tail.len, A.tail.r[0], A.tail.r[1]);
      this.neck = { xs: new Float32Array(3), ys: new Float32Array(3), rs: new Float32Array(A.neck.r) };

      // 走路：同側後腳先、前腳後（lateral sequence）；奔跑：後腳成對、前腳成對
      const leg = (front, near, walk, gallop) => ({
        front, near, walk, gallop,
        x0: front ? A.front.x : A.hind.x,
        xs: new Float32Array(4), ys: new Float32Array(4),
        rs: new Float32Array(front ? A.front.r : A.hind.r),
        toe: 0,
      });
      this.legs = [leg(false, false, 0.5, 0.12), leg(true, false, 0.75, 0.66), leg(false, true, 0, 0), leg(true, true, 0.25, 0.52)];
      // pad 補足節點以外的部分：尾端毛束、腳趾
      this.hull = [
        { xs: this.torso.xs, ys: this.torso.ys, pad: 2 },
        { xs: this.tail.xs, ys: this.tail.ys, rs: this.tail.rs, pad: A.tail.tuft },
        ...this.legs.map((L) => ({ xs: L.xs, ys: L.ys, rs: L.rs, pad: A.paw[0] })),
      ];
      this.skull = A.skull;

      this.pose = { lie: 0, crouch: 0, roar: 0, sleep: 0, reach: 0, dangle: 0, shake: 0, alert: 0 };
      this.want = { ...this.pose };
      this.rates = { lie: 2.6, crouch: 3.5, roar: 3.5, sleep: 1.6, reach: 9, dangle: 3, shake: 8, alert: 4 };
      this.head = { x: 0, y: 0, a: 0 };
    }

    updatePose(dt, env) {
      this.easePose(dt);
      const { A, pose, run, moving, phase, time } = this;
      const lie = pose.lie;
      const cr = pose.crouch * (1 - lie);
      const stand = 1 - lie;

      // --- 軀幹：走路時輕微起伏；奔跑時脊椎收縮（gather）與伸展（extend）交替
      const cyc = phase * TAU;
      const bob = Math.sin(cyc * 2) * 0.9 * moving * (1 - run) * stand;
      const flex = Math.cos(cyc - 5.84) * run * stand;
      const pitch = Math.sin(cyc - 0.31) * run * stand;
      const bounce = (2.4 + 2.4 * Math.cos((cyc - 5.84) * 2)) * run * stand;
      this.breathing += dt * (1.7 + run * 5);
      const breath = Math.sin(this.breathing) * (0.35 + lie * 0.55);
      const shiver = env.cold > 0.4 ? Math.sin(time * 70) * 0.28 * env.cold : 0;

      const hx = A.hip[0] + flex * 6 - pose.reach * 5;
      const hy = A.hip[1] + lie * A.lieDrop[0] + cr * A.crouch * 0.75 + bob - bounce + pitch * 2.6;
      const sx = A.sho[0] - flex * 5 + pose.reach * 5 + shiver;
      const sy = A.sho[1] + lie * A.lieDrop[1] + cr * A.crouch - bob * 0.7 - bounce - pitch * 3.4;
      this.hx = hx;
      this.hy = hy;
      this.shx = sx;
      this.shy = sy;
      const arch = flex * 5 - pose.reach * 2 + lie * 1.5 - cr * 2.2;
      this.torso.pose(hx, hy, sx, sy, arch, 1 + breath * 0.022);
      // 潛行時肩胛骨隨步伐在背線上起伏
      this.torso.ys[4] -= cr * (3 + Math.sin(cyc + 1.6) * 3 * moving);

      // --- 四肢
      const lift = lerp(A.gait.lift[0], A.gait.lift[1], run);
      for (const L of this.legs) {
        const S = L.front ? A.front : A.hind;
        const p = mod(phase + lerp(L.walk, L.gallop, run), 1);
        gait(p, this.duty, this.stride * moving, lift * moving, F);

        const fdx = L.near ? 0 : A.far[0];
        const fdy = L.near ? 0 : A.far[1];
        let fx = S.x + fdx + F.x * stand + run * S.runShift;
        let fy = fdy * stand + F.y * stand - S.sole;
        // 關節傾角：支撐期由前傾轉為後蹬，離地前腳跟先抬起；擺盪期先收後伸。
        // 兩期的首尾數值相接，腳離地與著地的瞬間才不會抖一下
        const push = smooth(0.66, 1, F.k);
        let tilt = F.down
          ? lerp(S.tilt[0], S.tilt[1], F.k) + (S.tilt[2] - S.tilt[1]) * push
          : lerp(S.tilt[2], S.tilt[0], smooth(0, 1, F.k));
        tilt = lerp(S.tilt[3], tilt, moving);
        const toe = F.down ? 0.9 * push : 0.9 * (1 - smooth(0, 0.55, F.k)) - 0.25 * Math.sin(Math.PI * F.k);
        L.toe = toe * moving * stand;

        if (lie > 0.01) {
          fx = lerp(fx, S.lie[0] - (L.near ? 0 : 6), lie);
          fy = lerp(fy, -S.sole - (L.near ? 0 : 1.5), lie);
          tilt = lerp(tilt, S.lie[1], lie);
        }
        if (pose.dangle > 0.01 && L.near) {
          fx = lerp(fx, S.x + (L.front ? 14 : 9), pose.dangle);
          fy = lerp(fy, L.front ? 15 : 12, pose.dangle);
          tilt = lerp(tilt, 0.1, pose.dangle);
          L.toe = lerp(L.toe, 1, pose.dangle);
        }
        if (pose.reach > 0.01) {
          fx = lerp(fx, L.front ? sx + 33 + fdx * 2 : hx - 32 + fdx * 2, pose.reach);
          fy = lerp(fy, L.front ? sy + 17 : hy + 21, pose.reach);
          tilt = lerp(tilt, L.front ? -0.9 : 1.1, pose.reach);
          L.toe = lerp(L.toe, L.front ? 0.2 : 1.6, pose.reach);
        }

        const rx = (L.front ? sx : hx) + S.root[0] + fdx * 0.6;
        const ry = (L.front ? sy : hy) + S.root[1];
        const px = Math.sin(tilt) * S.len[2];
        const py = -Math.cos(tilt) * S.len[2];
        ik(rx, ry, fx + px, fy + py, S.len[0], S.len[1], L.front ? -1 : 1, J);
        // IK 可能把末端拉回可及範圍，腳掌要跟著修正，否則最後一節會被拉長
        fx = J.ex - px;
        fy = J.ey - py;
        // 趴下時手肘平貼地面，不可陷入土裡
        const floor = lerp(20, -L.rs[1] * 0.82, lie * (1 - pose.dangle));
        L.xs[0] = rx;
        L.ys[0] = ry;
        L.xs[1] = J.jx;
        L.ys[1] = Math.min(J.jy, floor);
        L.xs[2] = J.ex;
        L.ys[2] = J.ey;
        L.xs[3] = fx;
        L.ys[3] = fy;
      }

      // --- 尾巴：基礎弧度 + 由根部往尾端傳遞的波
      const T = A.tail;
      const swing = 0.16 + run * 0.12 + lie * 0.1 + pose.alert * 0.2;
      this.wagging += dt * (1.5 + run * 3);
      for (let i = 0; i < this.tail.n; i++) {
        const k = i / (this.tail.n - 1);
        let a = lerp(T.a[0], T.a[1], smooth(0, 1, k));
        a = lerp(a, 3.02 + k * 0.35, run * 0.85);
        a = lerp(a, 2.2 + smooth(0, 0.6, k) * 0.85 + k * k * 0.5, lie * (1 - pose.dangle));
        a = lerp(a, 1.72 - k * k * 0.9, pose.dangle);
        this.tail.ang[i] = a + Math.sin(this.wagging - k * 3.1) * swing * (0.25 + k * 1.2);
      }
      this.tail.solve(hx + T.root[0], hy + T.root[1], this.elev / this.s, this.tilt);

      // --- 頭頸：依姿勢混合目標位置
      const H = A.head;
      const nod = Math.sin(cyc * 2 + 0.8) * 0.8 * moving * (1 - run);
      let ox = lerp(H.walk[0], H.run[0], run);
      let oy = lerp(H.walk[1], H.run[1], run);
      let oa = lerp(H.walk[2], H.run[2], run);
      const mixHead = (t, w) => {
        ox = lerp(ox, t[0], w);
        oy = lerp(oy, t[1], w);
        oa = lerp(oa, t[2], w);
      };
      mixHead(H.low, cr);
      mixHead(H.lie, lie);
      mixHead(H.sleep, lie * pose.sleep);
      mixHead(H.alert, pose.alert * (1 - cr));
      mixHead(H.roar, pose.roar);
      this.head.x = sx + ox;
      this.head.y = sy + oy + nod + breath * lie * 0.5;
      this.head.a = oa + Math.sin(time * 0.7) * 0.03 + Math.sin(time * 26) * 0.3 * pose.shake;

      const N = this.neck;
      N.xs[0] = sx + A.neck.from[0];
      N.ys[0] = sy + A.neck.from[1];
      N.xs[2] = this.head.x + A.neck.to[0];
      N.ys[2] = this.head.y + A.neck.to[1];
      N.xs[1] = (N.xs[0] + N.xs[2]) / 2 - 1;
      N.ys[1] = (N.ys[0] + N.ys[2]) / 2 - A.neck.arch;
    }

    // ---------------------------------------------------------- 繪製流程
    legPath(ctx, L) {
      const paw = this.A.paw;
      limb(ctx, L.xs, L.ys, L.rs, 4);
      const px = L.xs[3];
      const py = L.ys[3];
      const c = Math.cos(L.toe);
      const s = Math.sin(L.toe);
      const ex = px + paw[2] * c;
      const ey = py + paw[2] * s + 0.4;
      // 逆時針描繪，與 limb() 的繞行方向一致，重疊處才不會被 nonzero 規則挖空
      ctx.moveTo(ex + paw[0] * c, ey + paw[0] * s);
      ctx.ellipse(ex, ey, paw[0], paw[1], L.toe, 0, TAU, true);
    }

    /** 沿背脊描光（或積雪）：自臀部經背線、頸部上緣到頭後方 */
    backLine(ctx, inset, width, color) {
      const T = this.torso;
      const N = this.neck;
      ctx.beginPath();
      ctx.moveTo(T.xs[0] + inset * 0.8, T.ys[0] + inset * 0.6);
      for (let i = 1; i < 4; i++) {
        ctx.quadraticCurveTo(
          T.xs[i], T.ys[i] + inset,
          (T.xs[i] + T.xs[i + 1]) / 2, (T.ys[i] + T.ys[i + 1]) / 2 + inset,
        );
      }
      ctx.quadraticCurveTo(T.xs[4], T.ys[4] + inset, N.xs[1] - 2, N.ys[1] - N.rs[1] + inset);
      ctx.quadraticCurveTo(N.xs[1] + 6, N.ys[1] - N.rs[1] + inset * 0.7, N.xs[2] - 1, N.ys[2] - N.rs[2] + inset);
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.strokeStyle = color;
      ctx.stroke();
    }

    /** 沿腳掌前緣畫趾縫 */
    toes(ctx, L) {
      const paw = this.A.paw;
      const c = Math.cos(L.toe);
      const s = Math.sin(L.toe);
      for (let i = 0; i < 2; i++) {
        const u = paw[2] + paw[0] * (0.35 + i * 0.34);
        const x = L.xs[3] + u * c;
        const y = L.ys[3] + u * s;
        ctx.moveTo(x, y - 0.6);
        ctx.lineTo(x + 0.7, y + paw[1] * 0.75);
      }
    }

    paint(ctx, env) {
      const c = this.palette(ctx, env);
      const [hindFar, foreFar, hindNear, foreNear] = this.legs;

      // 遠側腿與尾巴壓暗，拉開前後層次
      ctx.fillStyle = c.far;
      ctx.beginPath();
      this.legPath(ctx, hindFar);
      this.legPath(ctx, foreFar);
      ctx.fill();
      this.paintTail(ctx, c);

      // 軀幹與花紋
      ctx.fillStyle = c.coat;
      ctx.beginPath();
      this.torso.path(ctx);
      ctx.fill();
      this.paintBody(ctx, c, env);

      ctx.fillStyle = c.coat;
      ctx.beginPath();
      limb(ctx, this.neck.xs, this.neck.ys, this.neck.rs, 3);
      ctx.fill();

      // 近側腿使用與軀幹相同的漸層，因此大腿與身體之間沒有接縫
      ctx.fillStyle = c.coat;
      ctx.beginPath();
      this.legPath(ctx, hindNear);
      ctx.fill();
      ctx.beginPath();
      this.legPath(ctx, foreNear);
      ctx.fill();
      this.paintPattern(ctx, c);
      if (this.detail > 0.5) {
        ctx.strokeStyle = c.crease;
        ctx.lineWidth = 0.9;
        ctx.lineCap = 'round';
        ctx.beginPath();
        const kx = hindNear.xs[1];
        const ky = hindNear.ys[1];
        if (this.pose.lie > 0.5) {
          // 趴臥時摺起的後腿：一道圓弧勾出大腿
          ctx.moveTo(this.hx + 4, this.hy - 9);
          ctx.quadraticCurveTo(kx + 11, ky - 5, kx + 7, ky + 9);
        } else {
          ctx.moveTo(this.hx + 12, this.hy + 2);
          ctx.quadraticCurveTo(kx + 8, ky - 9, kx + 6.4, ky - 1);
          ctx.moveTo(this.shx - 7, this.shy - 2);
          ctx.quadraticCurveTo(foreNear.xs[1] - 5, foreNear.ys[1] - 9, foreNear.xs[1] - 5, foreNear.ys[1]);
        }
        this.toes(ctx, hindNear);
        this.toes(ctx, foreNear);
        ctx.stroke();
      }

      if (env.lightA > 0.05) this.backLine(ctx, 1.5, 2.2, env.rim(0.55));
      if (env.frost > 0.05) this.backLine(ctx, 2, 4.4, env.snowRim(0.9));

      ctx.save();
      ctx.translate(this.head.x, this.head.y);
      ctx.rotate(this.head.a);
      ctx.scale(this.A.headScale, this.A.headScale);
      this.paintHead(ctx, c, env);
      ctx.restore();
    }

    /** 覆蓋全身的花紋（豹用）；預設沒有 */
    paintPattern() {}
  }

  SV.Animal = Animal;
  SV.Felid = Felid;
})();
