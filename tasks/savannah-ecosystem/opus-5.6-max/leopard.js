'use strict';
/* ==========================================================================
 * leopard.js — 花豹（Panthera pardus）
 *   習性：獨行、擅長隱匿；壓低身體潛行後突然衝刺，並會爬上金合歡樹休息。
 *   狀態：prowl（巡行）→ stalk（潛行）→ dash（衝刺）
 *         prowl → seek（走向樹）→ climb（垂直攀爬）→ perch（枝上休息）→ leap（躍下）
 *         任何狀態 → flee（受威脅時逃離；人在樹上時先躍下）
 * ========================================================================== */
(() => {
  const { TAU, lerp, smooth, rand, clamp, css, hex, mixRGB, Rng } = SV;
  const { dot, limb } = SV.rig;

  const ANATOMY = {
    hip: [-33, -37],
    sho: [22, -35.5],
    outline: [
      [-42, -40.5], [-35, -47], [-17, -48], [2, -45.5], [18, -48.5], [32, -48], [40, -39.5],
      [38, -27], [25, -19.6], [5, -19.4], [-13, -22], [-28, -26], [-41, -29],
    ],
    far: [5, -2.3],
    crouch: 9,
    lieDrop: [20, 18.5],
    front: { x: 25, root: [1, 4], len: [15.5, 15.5, 5.6], r: [8.8, 5.9, 4.2, 4.1], sole: 2.8, tilt: [-0.16, 0.42, 0.95, -0.05], lie: [52, -1.25], runShift: 9 },
    hind: { x: -38, root: [0, 1], len: [18, 17, 12], r: [11.6, 7, 3.9, 3.8], sole: 2.8, tilt: [-0.55, 0.22, 0.55, -0.42], lie: [-12, -1.35], runShift: 11 },
    paw: [5.7, 3.3, 2.2],
    tail: { root: [-7, -4], len: 78, r: [3.3, 2.4], a: [1.95, 3.7], tuft: 2 },
    neck: { from: [4, -4], to: [-6, 2], r: [12.6, 10.6, 8.8], arch: 0.8 },
    head: {
      walk: [32, -6.5, 0.06], run: [37, -4, 0.02], low: [34, 3, 0.05], lie: [26, -19, 0.02],
      sleep: [37, 5, 0.18], alert: [30, -17, -0.05], roar: [30, -17, -0.3],
    },
    headScale: 0.88,
    skull: [[4, -1, 20]],
    height: 62,
    gait: { runFrom: 62, runTo: 112, duty: [0.63, 0.34], stride: [33, 100], lift: [5.5, 15], shadow: 40 },
  };

  // ------------------------------------------------------------ 玫瑰斑
  // 以「靜止姿勢座標」預先產生；繪製時再套用軀幹的變形矩陣，花紋因此會跟著身體走
  const rosettes = (() => {
    const rng = new Rng(4242);
    const core = new Path2D();
    const ring = new Path2D();
    const spots = [];
    for (let i = 0; i < 2600 && spots.length < 110; i++) {
      const x = rng.range(-50, 46);
      const y = rng.range(-52, -16);
      // 背部與側腹是大玫瑰斑，越往腹部與肩頸越小且實心
      const r = y > -25 || x > 34 ? rng.range(1.3, 1.8) : rng.range(2.6, 3.5);
      if (spots.some((s) => Math.hypot(s.x - x, (s.y - y) * 1.1) < s.r + r + 1.5)) continue;
      spots.push({ x, y, r });
      if (r < 2) {
        ring.moveTo(x + r, y);
        ring.ellipse(x, y, r, r * 0.8, 0, 0, TAU);
        continue;
      }
      core.moveTo(x + r * 0.8, y);
      core.ellipse(x, y, r * 0.8, r * 0.62, 0, 0, TAU);
      const gap = (rng.next() * 5) | 0; // 玫瑰斑通常缺一角
      const turn = rng.range(0, TAU);
      for (let j = 0; j < 5; j++) {
        if (j === gap) continue;
        const a = turn + (j * TAU) / 5;
        const bx = x + Math.cos(a) * r;
        const by = y + Math.sin(a) * r * 0.8;
        ring.moveTo(bx, by);
        ring.ellipse(bx, by, r * 0.5, r * 0.28, a + Math.PI / 2, 0, TAU);
      }
    }
    return { core, ring };
  })();
  // 腿部斑點：t = 沿骨架的位置（0 根部 → 3 腳掌），o = 橫向偏移，r = 大小
  const LEG_SPOTS = [
    [0.7, 0.1, 1.9], [0.78, -0.72, 1.6], [0.85, 0.75, 1.6],
    [1.05, -0.45, 1.6], [1.2, 0.42, 1.5], [1.45, -0.35, 1.4], [1.7, 0.36, 1.3], [1.95, -0.3, 1.2], [2.3, 0.2, 1.1], [2.7, -0.3, 1],
  ];
  const NECK_SPOTS = [
    [0.2, -9, 2], [0.24, 7.6, 1.8], [0.42, -4.6, 1.9], [0.46, 2, 1.9], [0.58, -9.2, 1.7], [0.62, 6.4, 1.7],
    [0.72, -2.2, 1.7], [0.86, -6.4, 1.5], [0.88, 3.4, 1.6], [0.98, -1, 1.4],
  ];
  const HEAD_SPOTS = [
    [-8, -8, 1.1], [-4, -10.4, 1], [-10, -3, 1.2], [-6, -4.6, 1.2], [-1, -7.6, 1], [2.4, -10.2, 0.9], [4.6, -7.8, 0.8],
    [-8, 2, 1.2], [-3, 1, 1.1], [-5.6, 6, 1.2], [0, 5.4, 1], [3.6, 8.6, 0.9], [-1.4, 9.8, 1.1],
  ];

  const TOP_SPEED = 165; // 衝刺極速（本地單位 / 秒）
  const EXIT_ZONE = 160; // 右緣排隊離場的區域寬度

  const moodFor = (env, t) => {
    if (env.storm > 0.45 + t * 0.6) return 'nervous';
    if (env.cold > 0.35 + t) return 'cold';
    if (env.rain > 0.25 + t) return 'grumpy';
    return env.heat > 0.74 + t ? 'hot' : 'calm';
  };

  /** 尋找前方可攀爬、沒有其他豹佔用，而且不必穿過獅群就能抵達的樹 */
  function findTree(a) {
    const { trees } = a.world.scenery;
    for (const t of trees) {
      if (!t.climb || t.guest) continue;
      const gap = t.x - a.wrapX;
      if (gap > 90 && gap < 270 && a.herd.clearOfLions(t.z)) return t;
    }
    return null;
  }

  const STATES = {
    prowl: {
      enter(a) {
        a.setPose();
        a.accel = 1.6;
      },
      update(a, dt, env, t) {
        a.roam(1);
        if (a.fear > 0.3) return a.fsm.go('flee');
        const P = a.herd.profile;
        a.want.crouch = env.rain > 0.6 || env.cold > 0.5 ? 0.4 : 0.12;
        a.want.alert = env.storm > 0.5 ? 0.8 : 0;
        a.feel(moodFor(env, a.temper));
        a.climbCool -= dt * P.climb;
        if (a.climbCool < 0 && !a.shunsTrees) {
          const tree = findTree(a);
          if (tree) return a.fsm.go('seek', tree);
        }
        a.nextAct -= dt * P.act;
        if (a.nextAct < 0 && t > 1.5) a.fsm.go(Math.random() < P.stealth ? 'stalk' : 'dash');
      },
    },

    stalk: {
      enter(a) {
        a.setPose({ crouch: 1 });
        a.span = rand(2.6, 4.6);
        a.feel('focused', 2.6);
        a.world.bus.emit('note', { zh: `花豹 ${a.name} 壓低身子，在草叢中潛行`, key: 'stalk' });
      },
      update(a, dt, env, t) {
        a.roam(0.5);
        if (a.fear > 0.3) return a.fsm.go('flee');
        if (t > a.span) a.fsm.go('dash');
      },
    },

    dash: {
      enter(a) {
        a.setPose();
        a.accel = 3.4;
        a.span = rand(1.3, 2.1);
      },
      update(a, dt, env, t) {
        a.roam(lerp(3.1, 1.2, a.fear)); // 受驚時的步速本來就快，不再疊加
        if (t > a.span) {
          a.nextAct = rand(5, 10);
          a.fsm.go(a.fear > 0.3 ? 'flee' : 'prowl');
        }
      },
    },

    seek: {
      enter(a, tree) {
        a.setPose({ alert: 0.6 });
        a.tree = tree;
        tree.guest = a;
      },
      update(a) {
        const T = a.tree;
        const gap = T.x - a.wrapX;
        a.roam(gap < 90 ? 0.75 : 1);
        a.wantZ = T.z + 0.004;
        if (a.fear > 0.3 || gap < -10 || a.shunsTrees) {
          a.leaveTree();
          return a.fsm.go(a.fear > 0.3 ? 'flee' : 'prowl');
        }
        if (gap < 44 * a.s) {
          if (Math.abs(a.z - T.z) < 0.05) a.fsm.go('climb');
          else {
            a.leaveTree();
            a.climbCool = 6;
            a.fsm.go('prowl');
          }
        }
      },
    },

    climb: {
      enter(a) {
        a.setPose({ crouch: 0.75 });
        a.wantV = 0;
        a.v = 0; // 往前的速度轉為攀爬動作
        a.effort = 34;
        a.from = a.x;
        a.feel('focused', 2);
        a.world.bus.emit('note', { zh: `花豹 ${a.name} 爬上金合歡樹`, key: 'climb' });
      },
      update(a, dt, env, t) {
        const T = a.tree;
        const h = T.climb.limb * T.s; // 棲枝高度
        const reach = 40 * a.s; // 後腳離開地面所需的高度
        const k = clamp(t / 3, 0, 1);
        const rear = smooth(0, 0.24, k); // 1) 撲上樹幹，身體轉為直立
        const up = smooth(0.12, 0.82, k); // 2) 沿樹幹垂直向上
        const over = smooth(0.76, 1, k); // 3) 翻上棲枝，恢復水平
        const lean = T.climb.lean * T.s;
        const trunk = a.x - a.wrapX + T.x; // 樹幹在旅程座標中的位置
        a.wantV = 0;
        a.v = 0;
        a.x = lerp(lerp(a.from, trunk + lean * up - 1, rear), trunk + T.climb.perch * T.s, over);
        a.elev = lerp(lerp(0, reach * 0.75, rear), h - 4, up) + over * 5;
        a.tilt = -1.5 * rear * (1 - over) - T.climb.slope * over;
        a.effort = 34 * (1 - over * 0.6);
        a.wantZ = T.z + 0.004;
        if (over > 0.5) a.want.crouch = 0.2;
        if (k >= 1) a.fsm.go('perch');
      },
      exit(a) {
        a.effort = 0;
      },
    },

    perch: {
      enter(a) {
        a.setPose({ lie: 1, dangle: 1 });
        a.span = rand(6, 10) * a.herd.profile.rest;
        a.feel('content', 3);
      },
      update(a, dt, env, t) {
        const T = a.tree;
        a.wantV = 0;
        // 位置始終由樹枝推算，視窗縮放、樹木重建後仍會待在枝上
        a.x += T.x + T.climb.perch * T.s - a.wrapX;
        a.elev = T.climb.limb * T.s + 1;
        a.want.sleep = t > 2.5 && Math.sin(t * 0.7) > 0 && env.storm < 0.3 ? 0.8 : 0;
        if (a.fear > 0.3 || t > a.span || (t > 1.2 && a.shunsTrees)) a.fsm.go('leap');
      },
    },

    leap: {
      enter(a) {
        a.setPose({ crouch: 1, alert: 0.4 });
        a.from = a.x;
        a.high = a.elev;
        a.tilt0 = a.tilt;
      },
      update(a, dt, env, t) {
        const wind = 0.62; // 起跳前的預備動作
        const air = 0.72;
        a.wantV = 0;
        if (t < wind) return;
        const k = clamp((t - wind) / air, 0, 1);
        a.want.crouch = 0;
        a.want.reach = k < 0.82 ? 1 : 0;
        a.x = a.from + 118 * a.s * k;
        a.elev = Math.max(0, a.high * (1 - k * k) + 26 * a.s * Math.sin(Math.PI * k) * (1 - k * 0.4));
        a.tilt = lerp(a.tilt0 - 0.3 * Math.sin(Math.PI * Math.min(1, k * 2)), 0.62, smooth(0.2, 0.75, k)) * (1 - smooth(0.82, 1, k));
        a.pose.crouch = Math.max(a.pose.crouch, 0.9 * smooth(0.76, 1, k)); // 前腳觸地前就開始屈身，吸收衝擊
        if (k >= 1) {
          a.elev = 0;
          a.tilt = 0;
          a.v = 46 * a.s; // 落地後順勢前衝
          a.leaveTree();
          a.climbCool = rand(16, 30);
          a.world.onLand(a);
          a.fsm.go(a.fear > 0.3 ? 'flee' : 'prowl');
        }
      },
    },

    flee: {
      enter(a) {
        a.setPose();
        a.accel = 3;
        a.feel('scared', 2.4);
      },
      update(a, dt, env, t) {
        a.roam(1.2);
        if (t > 0.8 && a.fear < 0.16) a.fsm.go('prowl');
      },
    },
  };

  class Leopard extends SV.Felid {
    constructor(spec, world) {
      super(spec, world, ANATOMY);
      this.species = 'leopard';
      this.label = { zh: '花豹', latin: 'Panthera pardus' };
      this.tree = null;
      this.climbCool = spec.climbCool ?? rand(2, 12);
      this.restAngle = Math.atan2(ANATOMY.sho[1] - ANATOMY.hip[1], ANATOMY.sho[0] - ANATOMY.hip[0]);
      this.initStates(STATES, 'prowl');
    }

    /**
     * 獨行：只看自己的領域速度，不跟隨任何同伴
     * 在畫面外時加快腳步；輪到別的豹離場時先放慢等候，讓場上隨時至少有兩隻花豹
     */
    roam(factor) {
      let k = factor;
      if (!this.visible) k = factor * 2.6;
      else if (this.mustWait()) k = Math.min(factor, 1) * 0.3;
      this.wantV = Math.min(this.herd.v * k, TOP_SPEED * this.s);
      this.wantZ = this.herd.z;
    }

    /** 雷暴與龍捲風時高樹是危險的地方：不上樹，已經在樹上的也會下來 */
    get shunsTrees() {
      return this.herd.profile.climb < 0.2;
    }

    /** 離場排隊：右緣前方還有豹正要離開，或有豹尚未回到畫面時，就不急著走出去 */
    mustWait() {
      const { view, byspecies } = this.world;
      if (this.wrapX < view.W - EXIT_ZONE) return false;
      for (const { members: [o] } of byspecies.leopard) {
        if (o !== this && (!o.visible || o.wrapX > this.wrapX)) return true;
      }
      return false;
    }

    leaveTree() {
      if (this.tree) this.tree.guest = null;
      this.tree = null;
    }

    palette(ctx, env) {
      if (this.palKey === env.coatKey) return this.pal;
      this.palKey = env.coatKey;
      const wet = 1 - env.wet * 0.18;
      const k = (h) => css(mixRGB([0, 0, 0], hex(h), wet));
      const grad = (y0) => {
        const g = ctx.createLinearGradient(0, y0, 0, 0);
        g.addColorStop(0, k('#e2a546'));
        g.addColorStop(0.34, k('#dfa950'));
        g.addColorStop(0.62, k('#e9c98d'));
        g.addColorStop(1, k('#d6ab6a'));
        return g;
      };
      this.pal = {
        coat: null, standCoat: grad(-49), lying: grad(-30),
        far: k('#9c6c31'), belly: k('#f7ead0'), core: k('#b67a2c'), spot: k('#2a1a10'), farSpot: k('#4a3018'),
        ink: '#24150c', crease: 'rgba(80,44,14,.38)', face: k('#e3a94e'),
      };
      return this.pal;
    }

    paint(ctx, env) {
      const p = this.palette(ctx, env);
      p.coat = this.pose.lie > 0.5 ? p.lying : p.standCoat;
      super.paint(ctx, env);
    }

    paintTail(ctx, c) {
      const t = this.tail;
      if (this.detail > 0.5) {
        ctx.fillStyle = c.farSpot;
        ctx.beginPath();
        for (const L of [this.legs[0], this.legs[1]]) this.legSpots(ctx, L);
        ctx.fill();
      }
      ctx.fillStyle = c.face;
      ctx.beginPath();
      t.path(ctx);
      ctx.fill();
      ctx.fillStyle = c.spot;
      ctx.beginPath();
      for (let i = 1; i < t.n - 1; i++) {
        const mx = (t.xs[i] + t.xs[i + 1]) / 2;
        const my = (t.ys[i] + t.ys[i + 1]) / 2;
        ctx.moveTo(mx + 2.4, my);
        ctx.ellipse(mx, my, i > 6 ? 1.7 : 2.3, i > 6 ? 2.7 : 1.5, t.ang[i], 0, TAU);
      }
      const e = t.n - 1;
      dot(ctx, t.xs[e], t.ys[e], 2.7);
      ctx.fill();
    }

    paintBody(ctx, c) {
      ctx.save();
      ctx.beginPath();
      this.torso.path(ctx);
      ctx.clip();
      // 白色腹部
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = c.belly;
      ctx.beginPath();
      ctx.ellipse((this.hx + this.shx) / 2 + 3, (this.hy + this.shy) / 2 + 17.5, 36, 5.4, 0.03, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    /** 花紋畫在「軀幹 ∪ 頸 ∪ 近側腿」的聯集裡，斑點才會自然跨過肢體交界 */
    paintPattern(ctx, c) {
      const N = this.neck;
      const [, , hind, fore] = this.legs;
      ctx.save();
      ctx.beginPath();
      this.torso.path(ctx);
      limb(ctx, N.xs, N.ys, N.rs, 3);
      this.legPath(ctx, hind);
      this.legPath(ctx, fore);
      ctx.clip();

      ctx.fillStyle = c.spot;
      ctx.beginPath();
      for (const [k, o, r] of NECK_SPOTS) {
        const x = lerp(N.xs[0], N.xs[2], k);
        const y = lerp(N.ys[0], N.ys[2], k) + o;
        ctx.moveTo(x + r, y);
        ctx.ellipse(x, y, r, r * 0.72, -0.3, 0, TAU);
      }
      this.legSpots(ctx, hind);
      this.legSpots(ctx, fore);
      ctx.fill();

      // 把靜止座標中的玫瑰斑對齊到目前的脊椎方向與長度
      const dx = this.shx - this.hx;
      const dy = this.shy - this.hy;
      ctx.translate(this.hx, this.hy);
      ctx.rotate(Math.atan2(dy, dx) - this.restAngle);
      ctx.scale(Math.hypot(dx, dy) / this.torso.len, 1);
      ctx.translate(-ANATOMY.hip[0], -ANATOMY.hip[1]);
      ctx.fillStyle = c.core;
      ctx.fill(rosettes.core);
      ctx.fillStyle = c.spot;
      ctx.fill(rosettes.ring);
      ctx.restore();
    }

    legSpots(ctx, L) {
      for (const [t, o, r] of LEG_SPOTS) {
        const i = Math.min(2, t | 0);
        const k = t - i;
        const dx = L.xs[i + 1] - L.xs[i];
        const dy = L.ys[i + 1] - L.ys[i];
        const len = Math.hypot(dx, dy) || 1;
        const w = lerp(L.rs[i], L.rs[i + 1], k) * o;
        const x = L.xs[i] + dx * k - (dy / len) * w;
        const y = L.ys[i] + dy * k + (dx / len) * w;
        ctx.moveTo(x + r, y);
        ctx.ellipse(x, y, r, r * 0.74, 0.5, 0, TAU);
      }
    }

    ear(ctx, c, x, y, far) {
      ctx.fillStyle = c.spot;
      ctx.beginPath();
      ctx.ellipse(x, y, 3.8, 4.3, -0.25, 0, TAU);
      ctx.fill();
      if (far) return;
      ctx.fillStyle = c.belly;
      ctx.beginPath();
      ctx.ellipse(x + 0.7, y + 0.9, 2.3, 2.7, -0.25, 0, TAU);
      ctx.fill();
    }

    paintHead(ctx, c) {
      this.ear(ctx, c, 1, -11.4, true);
      ctx.fillStyle = c.face;
      ctx.beginPath();
      ctx.moveTo(-10, 8);
      ctx.bezierCurveTo(-15, 1, -13, -9.6, -4, -12);
      ctx.bezierCurveTo(3, -13.6, 9, -10.6, 11.4, -6);
      ctx.bezierCurveTo(14, -3.6, 17.6, -3.4, 20, -1.9);
      ctx.bezierCurveTo(22.6, -0.4, 22.8, 2.4, 21.4, 4.6);
      ctx.bezierCurveTo(21.8, 8.4, 19.4, 11, 15, 11.4);
      ctx.bezierCurveTo(8, 13.2, -3, 13.4, -10, 8);
      ctx.fill();

      ctx.fillStyle = c.belly;
      ctx.beginPath();
      ctx.ellipse(16.4, 4.6, 5.8, 4.7, -0.12, 0, TAU);
      ctx.ellipse(12, 9.4, 7, 3.2, -0.12, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(8.2, 0.6, 3.4, 1.7, 0.3, 0, TAU);
      ctx.ellipse(7.6, -7.2, 2.6, 1.2, 0.5, 0, TAU);
      ctx.fill();

      ctx.fillStyle = c.spot;
      ctx.beginPath();
      for (const [x, y, r] of HEAD_SPOTS) dot(ctx, x, y, r);
      ctx.fill();

      ctx.fillStyle = '#a4574a';
      ctx.beginPath();
      ctx.moveTo(18.6, -2.2);
      ctx.quadraticCurveTo(22.7, -1.9, 22.5, 0.8);
      ctx.quadraticCurveTo(20.8, 2.6, 19.4, 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = c.ink;
      ctx.lineCap = 'round';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(21, 2.5);
      ctx.quadraticCurveTo(20, 6.4, 16.4, 6.8);
      ctx.quadraticCurveTo(12.6, 7.2, 10.4, 5.4);
      ctx.stroke();

      if (this.detail > 0.9) {
        ctx.fillStyle = c.ink;
        ctx.beginPath();
        for (let i = 0; i < 6; i++) dot(ctx, 13.4 + (i % 3) * 2, 3 + ((i * 3) % 4) * 0.8, 0.5);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,250,235,.75)';
        ctx.lineWidth = 0.45;
        ctx.beginPath();
        for (let i = 0; i < 3; i++) {
          ctx.moveTo(15, 3.6 + i * 1.2);
          ctx.quadraticCurveTo(9, 6 + i * 2.4, 3, 6.4 + i * 3.4);
        }
        ctx.stroke();
      }

      // 眼睛
      const closed = this.blink || (this.pose.sleep > 0.5 && this.pose.lie > 0.5);
      if (closed) {
        ctx.strokeStyle = c.ink;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(6, -3);
        ctx.quadraticCurveTo(8.4, -1.7, 11, -2.6);
        ctx.stroke();
      } else {
        ctx.fillStyle = c.ink;
        ctx.beginPath();
        ctx.ellipse(8.4, -3.2, 2.9, 2.1, 0.26, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#d6cf57';
        ctx.beginPath();
        ctx.arc(8.7, -3.2, 1.6, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#140d06';
        ctx.beginPath();
        ctx.arc(9, -3.2, 0.8, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(9.3, -3.8, 0.42, 0, TAU);
        ctx.fill();
      }
      this.ear(ctx, c, -5.4, -11, false);
    }
  }

  SV.Leopard = Leopard;
})();
