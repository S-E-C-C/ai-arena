'use strict';
/* ==========================================================================
 * lion.js — 獅子（Panthera leo）
 *   習性：成群移動、步調從容；乾季烈日下常整群趴下休息，公獅偶爾吼叫宣示領域。
 *   狀態：walk（巡邏）→ rest（趴臥）/ roar（吼叫）/ shake（甩水）/ flee（奔逃）
 * ========================================================================== */
(() => {
  const { TAU, smooth, rand, css, hex, mixRGB, Rng } = SV;
  const { dot } = SV.rig;

  // 單位為「動物本地座標」：地面 y = 0，肩高約 60
  const ANATOMY = {
    hip: [-34, -47],
    sho: [23, -45],
    outline: [
      [-46, -51], [-38, -58.5], [-20, -60], [0, -58], [18, -61.5], [34, -61], [43, -50],
      [42, -35], [28, -25.5], [6, -25], [-14, -28.5], [-30, -33], [-45, -38],
    ],
    far: [5, -2.6],
    crouch: 9,
    lieDrop: [27, 24.5],
    front: { x: 26, root: [1, 4], len: [20, 19, 6.5], r: [10.5, 7, 4.9, 4.7], sole: 3.3, tilt: [-0.16, 0.42, 0.95, -0.05], lie: [57, -1.25], runShift: 7 },
    hind: { x: -39, root: [0, 1], len: [22, 21, 14], r: [13.5, 8.4, 4.6, 4.4], sole: 3.3, tilt: [-0.55, 0.22, 0.55, -0.38], lie: [-11, -1.35], runShift: 9 },
    paw: [6.3, 3.7, 2.4],
    tail: { root: [-9, -5], len: 58, r: [3, 1.5], a: [1.98, 2.7], tuft: 11 },
    neck: { from: [5, -4], to: [-7, 3], r: [16, 13.5, 10.5], arch: 1.5 },
    head: {
      walk: [36, -15, 0.05], run: [41, -11, 0.04], low: [38, -3, 0.12], lie: [28, -24, 0.02],
      sleep: [41, 5, 0.2], alert: [33, -23, -0.05], roar: [33, -25, -0.42],
    },
    headScale: 1,
    skull: [[5, 0, 22.5]],
    height: 86,
    gait: { runFrom: 58, runTo: 100, duty: [0.64, 0.38], stride: [38, 94], lift: [6.5, 15], shadow: 46 },
  };
  // 幼獅：身體比例相同，但頭與腳掌相對較大
  const CUB = {
    ...ANATOMY,
    headScale: 1.36,
    head: { ...ANATOMY.head, walk: [37, -21, 0.02], run: [40, -17, 0.02], lie: [30, -27, 0], alert: [34, -28, -0.05] },
    paw: [7.2, 4.4, 2.2],
    height: 96,
  };
  const MANE = [-14, 12, 37]; // 鬃毛飄動時的最大範圍（頭部座標的圓）

  const COAT = {
    m: { top: '#dfa95f', mid: '#c98d45', low: '#9f6833', belly: '#edd2a0', far: '#8a5829', ink: '#4b2a15' },
    f: { top: '#e3b878', mid: '#cf9c5a', low: '#a5723c', belly: '#f0d9ae', far: '#8f6034', ink: '#553319' },
    c: { top: '#e9c486', mid: '#d6ab69', low: '#b0804a', belly: '#f6e4c0', far: '#99703f', ink: '#5d3a1f' },
  };

  // 每一綹鬃毛使用固定亂數，輪廓才不會每幀抖動
  const rng = new Rng(77);
  const LOCKS = Array.from({ length: 26 }, () => ({ r: rng.range(0.9, 1.13), lag: rng.range(0, TAU), w: rng.range(0.85, 1.15) }));

  const moodFor = (env, t) => {
    if (env.storm > 0.45 + t * 0.6) return 'nervous';
    if (env.cold > 0.35 + t) return 'cold';
    if (env.rain > 0.25 + t) return 'grumpy';
    if (env.heat > 0.68 + t) return 'hot';
    return env.seasonBlend > 0.7 + t && env.sun.a > 0.5 ? 'happy' : 'calm';
  };

  const STATES = {
    walk: {
      enter(a) {
        a.setPose();
        a.lagTime = rand(0.1, 1.3);
      },
      update(a, dt, env) {
        a.follow(dt, env);
        if (a.fear > 0.3) return a.fsm.go('flee');
        if (a.herd.mode === 'rest') {
          // 成員各自晚一點趴下，看起來才像陸續找位置，而不是同時按下開關
          a.lagTime -= dt;
          if (a.lagTime < 0) a.fsm.go('rest');
          return;
        }
        a.want.alert = env.storm > 0.5 ? 1 : 0;
        a.want.crouch = env.rain > 0.7 ? 0.35 : 0;
        a.feel(moodFor(env, a.temper));
        a.nextAct -= dt * a.herd.profile.act;
        if (a.nextAct < 0 && a.onStage(0.1, 0.86)) {
          a.nextAct = rand(7, 15);
          if (env.rain > 0.25 && !a.young) a.fsm.go('shake');
          else if (a.sex === 'm' && env.storm < 0.4) a.fsm.go('roar');
        }
      },
    },

    rest: {
      enter(a) {
        a.setPose({ lie: 1 });
        a.wantV = 0;
        a.lagTime = rand(0.2, 1.4);
        a.napAt = rand(1.5, 4);
        a.feel('sleepy', 3);
      },
      update(a, dt, env, t) {
        a.wantV = 0;
        a.want.sleep = t > a.napAt && Math.sin(t * 0.5 + a.lagTime * 4) > -0.2 ? 1 : 0;
        if (a.fear > 0.25) return a.fsm.go('flee');
        if (a.herd.mode !== 'rest') {
          a.want.sleep = 0;
          a.lagTime -= dt;
          if (a.lagTime < 0) a.fsm.go('walk');
        }
      },
    },

    roar: {
      enter(a) {
        a.setPose({ roar: 1 });
        a.feel('proud', 2.4);
        a.world.bus.emit('note', { zh: `公獅 ${a.name} 仰頭吼叫，宣示領域`, key: 'roar' });
      },
      update(a, dt, env, t) {
        a.wantV = a.herd.v * 0.12;
        if (t > 2.5 || a.fear > 0.3) a.fsm.go('walk');
      },
    },

    shake: {
      enter(a) {
        a.setPose({ shake: 1 });
      },
      update(a, dt, env, t) {
        a.follow(dt, env, 0.6);
        a.world.onShake(a, dt);
        if (t > 1.1) a.fsm.go('walk');
      },
    },

    flee: {
      enter(a) {
        a.setPose();
        a.feel('scared', 2.4);
      },
      update(a, dt, env, t) {
        a.follow(dt, env);
        if (t > 0.8 && a.fear < 0.16) a.fsm.go('walk');
      },
    },
  };

  class Lion extends SV.Felid {
    constructor(spec, world) {
      super(spec, world, spec.young ? CUB : ANATOMY);
      this.species = 'lion';
      this.label = { zh: spec.young ? '幼獅' : spec.sex === 'm' ? '公獅' : '母獅', latin: 'Panthera leo' };
      this.tone = COAT[spec.young ? 'c' : this.sex];
      this.maned = this.sex === 'm' && !this.young;
      if (this.maned) this.skull = [...this.skull, MANE];
      this.lagTime = 0;
      this.initStates(STATES, 'walk');
    }

    palette(ctx, env) {
      if (this.palKey === env.coatKey) return this.pal;
      this.palKey = env.coatKey;
      const wet = 1 - env.wet * 0.2; // 淋濕後毛色變深
      const T = this.tone;
      const k = (h) => css(mixRGB([0, 0, 0], hex(h), wet));
      const shade = (y0, mid) => {
        const g = ctx.createLinearGradient(0, y0, 0, 0);
        g.addColorStop(0, k(T.top));
        g.addColorStop(mid, k(T.mid));
        g.addColorStop(1, k(T.low));
        return g;
      };
      const standing = shade(-62, 0.38);
      this.pal = {
        coat: standing, standing, lying: shade(-36, 0.55),
        far: k(T.far), belly: k(T.belly), face: k(T.top), tail: k(T.mid), ink: T.ink,
        crease: 'rgba(84,46,18,.4)',
        mane: [k('#40230f'), k('#673918'), k('#905527'), k('#b67839')],
      };
      return this.pal;
    }

    paint(ctx, env) {
      const p = this.palette(ctx, env);
      p.coat = this.pose.lie > 0.5 ? p.lying : p.standing;
      super.paint(ctx, env);
    }

    paintTail(ctx, c) {
      const t = this.tail;
      ctx.fillStyle = c.tail;
      ctx.beginPath();
      t.path(ctx);
      ctx.fill();
      // 尾端深色毛束
      const e = t.n - 1;
      ctx.save();
      ctx.translate(t.xs[e], t.ys[e]);
      ctx.rotate(Math.atan2(t.ys[e] - t.ys[e - 2], t.xs[e] - t.xs[e - 2]));
      ctx.fillStyle = c.mane[0];
      ctx.beginPath();
      ctx.moveTo(-5, 0);
      ctx.quadraticCurveTo(0, -5, 11, -0.5);
      ctx.quadraticCurveTo(1, 5.4, -5, 0);
      ctx.fill();
      ctx.restore();
    }

    paintBody(ctx, c) {
      ctx.save();
      ctx.beginPath();
      this.torso.path(ctx);
      ctx.clip();
      // 腹側淺色毛
      ctx.globalAlpha = 0.6;
      ctx.fillStyle = c.belly;
      ctx.beginPath();
      ctx.ellipse((this.hx + this.shx) / 2 + 2, (this.hy + this.shy) / 2 + 21, 34, 6.5, 0.04, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = 1;
      if (this.young) {
        // 幼獅身上仍留有淡斑
        ctx.fillStyle = 'rgba(140,92,48,.3)';
        ctx.beginPath();
        for (let i = 0; i < 9; i++) dot(ctx, this.hx + 2 + i * 6.2, this.hy + 1 + ((i * 7) % 5) * 1.7, 1.9);
        ctx.fill();
      }
      ctx.restore();
    }

    /** 一層鬃毛：一綹綹朝後下方彎曲的火焰狀輪廓，隨風與步伐擺動 */
    maneLayer(ctx, cx, cy, rx, ry, from, to, count, flow, sway) {
      const step = (to - from) / count;
      ctx.beginPath();
      let x0 = 0;
      let y0 = 0;
      for (let i = 0; i <= count; i++) {
        const L = LOCKS[i % LOCKS.length];
        const a = from + step * i;
        const nx = cx + Math.cos(a) * rx * 0.8;
        const ny = cy + Math.sin(a) * ry * 0.8;
        if (i === 0) {
          ctx.moveTo(nx, ny);
          x0 = nx;
          y0 = ny;
          continue;
        }
        const m = a - step * 0.5 * L.w;
        const wave = Math.sin(this.time * 2.3 + L.lag) * 1.3 * sway;
        const tx = cx + Math.cos(m) * rx * L.r - flow * 0.55 + wave - sway * 1.6;
        const ty = cy + Math.sin(m) * ry * L.r + flow + wave * 0.4;
        const p = a - step * 0.78;
        const q = a - step * 0.1;
        ctx.quadraticCurveTo(cx + Math.cos(p) * rx * 1.05, cy + Math.sin(p) * ry * 1.05, tx, ty);
        ctx.quadraticCurveTo(cx + Math.cos(q) * rx * 0.93, cy + Math.sin(q) * ry * 0.93, nx, ny);
      }
      // 前緣往臉部內側收，之後會被臉遮住，不留下直線切口
      ctx.quadraticCurveTo(cx + rx * 0.62, cy, x0, y0);
      ctx.closePath();
    }

    ear(ctx, c, x, y, far) {
      ctx.fillStyle = far ? c.far : c.face;
      ctx.beginPath();
      ctx.ellipse(x, y, 5, 5.4, -0.35, 0, TAU);
      ctx.fill();
      if (far) return;
      ctx.fillStyle = this.maned ? '#6d3f1d' : '#8f5f35';
      ctx.beginPath();
      ctx.ellipse(x + 0.6, y + 0.8, 2.9, 3.4, -0.35, 0, TAU);
      ctx.fill();
    }

    /** 下顎獨立成一塊，以頰部為軸旋轉；closed 時與上唇密合 */
    jaw(ctx, c, open) {
      if (open > 0.03) {
        const s = Math.sin(open);
        ctx.fillStyle = '#4f1a17';
        ctx.beginPath();
        ctx.moveTo(4, 6);
        ctx.lineTo(23, 5.4);
        ctx.lineTo(21 - s * 6, 8 + s * 21);
        ctx.lineTo(3, 11);
        ctx.fill();
        ctx.fillStyle = '#c9675b';
        ctx.beginPath();
        ctx.ellipse(12, 8.6 + s * 9, 6.4, 1.9, open * 0.9, 0, TAU);
        ctx.fill();
      }
      ctx.save();
      ctx.translate(2, 7);
      ctx.rotate(open);
      ctx.fillStyle = c.face;
      ctx.beginPath();
      ctx.moveTo(-4, -2);
      ctx.lineTo(20.6, -0.6);
      ctx.quadraticCurveTo(21.4, 2.8, 17.6, 4.4);
      ctx.quadraticCurveTo(11, 6.4, 4, 6.4);
      ctx.quadraticCurveTo(-3, 6.4, -7, 2.6);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = c.belly;
      ctx.beginPath();
      ctx.moveTo(6, -0.4);
      ctx.lineTo(20.6, -0.6);
      ctx.quadraticCurveTo(21.4, 2.8, 17.6, 4.4);
      ctx.quadraticCurveTo(11, 6.2, 5, 5.2);
      ctx.closePath();
      ctx.fill();
      if (open > 0.03) {
        ctx.fillStyle = '#fff8e6';
        ctx.beginPath();
        ctx.moveTo(16.4, 0);
        ctx.quadraticCurveTo(17.4, -2.6, 17.4, -4.4);
        ctx.quadraticCurveTo(18.8, -2.4, 19, 0);
        ctx.fill();
      }
      ctx.restore();
      if (open > 0.03) {
        ctx.fillStyle = '#fff8e6';
        ctx.beginPath();
        ctx.moveTo(19.6, 6);
        ctx.quadraticCurveTo(20.6, 10, 20.4, 12.4);
        ctx.quadraticCurveTo(22.6, 9.4, 22.8, 5.6);
        ctx.fill();
      }
    }

    paintHead(ctx, c, env) {
      const sway = 0.35 + env.wind * 1.1 + this.run;
      if (this.maned) {
        ctx.fillStyle = c.mane[0];
        this.maneLayer(ctx, -11, 9, 27, 30, -1.05, -5.6, 22, 3.4, sway);
        ctx.fill();
        ctx.fillStyle = c.mane[1];
        this.maneLayer(ctx, -9.5, 6, 23, 25, -1.05, -5.55, 19, 2.8, sway * 0.8);
        ctx.fill();
        ctx.fillStyle = c.mane[2];
        this.maneLayer(ctx, -7, 3.5, 18.5, 19.5, -1.1, -5.5, 16, 2, sway * 0.6);
        ctx.fill();
        ctx.fillStyle = c.mane[3];
        this.maneLayer(ctx, -4.5, 1.5, 14.6, 15, -1.2, -5.4, 13, 1.4, sway * 0.4);
        ctx.fill();
      }
      this.ear(ctx, c, 0, -12.2, true);
      const open = smooth(0.25, 0.8, this.pose.roar) * 0.55;
      this.jaw(ctx, c, open);

      // 頭骨與口鼻；公獅的臉頰後緣帶有毛束，與鬃毛交錯
      ctx.fillStyle = c.face;
      ctx.beginPath();
      if (this.maned) {
        ctx.moveTo(-1, 12.4);
        ctx.quadraticCurveTo(-8, 13.4, -12.6, 11.4);
        ctx.quadraticCurveTo(-9.4, 9.4, -9.4, 6.6);
        ctx.quadraticCurveTo(-13, 6.4, -16, 3.4);
        ctx.quadraticCurveTo(-11.6, 2.8, -10.6, -0.4);
        ctx.quadraticCurveTo(-14, -1.8, -15.4, -5.4);
        ctx.quadraticCurveTo(-11, -4.6, -9.8, -7.4);
        ctx.quadraticCurveTo(-9, -11, -4, -12.6);
      } else {
        ctx.moveTo(-8, 10.4);
        ctx.bezierCurveTo(-15, 3, -13.5, -10, -4, -12.6);
      }
      ctx.bezierCurveTo(3, -14.6, 9, -11, 11.5, -6.6);
      ctx.bezierCurveTo(14.5, -4.4, 19.5, -4, 22.5, -2.4);
      ctx.bezierCurveTo(25.4, -0.8, 25.6, 2.4, 24, 4.8);
      ctx.quadraticCurveTo(22.6, 7.6, 17, 7.8);
      ctx.quadraticCurveTo(12, 8, 9, 9);
      ctx.quadraticCurveTo(4, 13.2, -1, 12.4);
      ctx.fill();

      // 口鼻與眼下的淺色毛
      ctx.fillStyle = c.belly;
      ctx.beginPath();
      ctx.ellipse(18.2, 3.6, 6.2, 4.3, -0.1, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(8.4, 0.3, 3.7, 1.8, 0.3, 0, TAU);
      ctx.fill();

      // 鼻樑陰影與鼻頭
      ctx.fillStyle = 'rgba(120,70,30,.22)';
      ctx.beginPath();
      ctx.moveTo(10, -6.5);
      ctx.quadraticCurveTo(17, -4.2, 22.4, -2.2);
      ctx.quadraticCurveTo(16, -0.6, 11, -2.6);
      ctx.fill();
      ctx.fillStyle = '#5f3226';
      ctx.beginPath();
      ctx.moveTo(20.8, -2.8);
      ctx.quadraticCurveTo(25.6, -2.4, 25.3, 0.6);
      ctx.quadraticCurveTo(23.7, 2.8, 21.8, 0.4);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = c.ink;
      ctx.lineCap = 'round';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(23.8, 2.4);
      ctx.quadraticCurveTo(22.8, 7, 17.6, 7.5);
      ctx.quadraticCurveTo(13, 7.8, 9.8, 8.6);
      ctx.stroke();
      this.paintEye(ctx, c, 8.6, -3.6);
      if (this.detail > 0.9) {
        ctx.fillStyle = 'rgba(70,40,20,.7)';
        ctx.beginPath();
        for (let i = 0; i < 5; i++) dot(ctx, 15.6 + (i % 3) * 2, 2.2 + ((i * 3) % 4) * 0.8, 0.45);
        ctx.fill();
      }
      this.ear(ctx, c, -5.4, -11.8, false);
      if (this.maned) {
        // 耳根前後的毛束，讓耳朵埋進鬃毛裡
        ctx.fillStyle = c.mane[2];
        this.maneLayer(ctx, -9, -5.4, 6.6, 6.4, -1.5, -4.5, 6, 0.8, sway * 0.3);
        ctx.fill();
      }

      if (open > 0.25) {
        // 吼叫聲波
        ctx.strokeStyle = 'rgba(255,240,208,.8)';
        ctx.lineWidth = 1.3;
        for (let i = 0; i < 3; i++) {
          const k = (this.time * 1.3 + i / 3) % 1;
          ctx.globalAlpha = (1 - k) * open * 1.5;
          ctx.beginPath();
          ctx.arc(20, 9, 14 + k * 30, -0.3, 0.5);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
    }

    paintEye(ctx, c, x, y) {
      if (this.blink || (this.pose.sleep > 0.5 && this.pose.lie > 0.5)) {
        ctx.strokeStyle = c.ink;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(x - 2.4, y + 0.2);
        ctx.quadraticCurveTo(x, y + 1.5, x + 2.5, y + 0.6);
        ctx.stroke();
        return;
      }
      ctx.fillStyle = c.ink;
      ctx.beginPath();
      ctx.ellipse(x, y, 2.9, 2, 0.22, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#e8a52c';
      ctx.beginPath();
      ctx.arc(x + 0.3, y + 0.1, 1.5, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#1d0f07';
      ctx.beginPath();
      ctx.arc(x + 0.6, y + 0.1, 0.78, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(x + 0.9, y - 0.5, 0.42, 0, TAU);
      ctx.fill();
      // 上眼線往眉骨收，眼神較沉穩
      ctx.strokeStyle = c.ink;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(x - 3.6, y - 0.6);
      ctx.quadraticCurveTo(x - 0.4, y - 2.8, x + 3.2, y - 0.4);
      ctx.stroke();
    }
  }

  SV.Lion = Lion;
})();
