'use strict';
/* ==========================================================================
 * fauna.js — 配角動物：遠景的鳥群、長頸鹿與牛羚，以及象背上的牛椋鳥
 *   遠景獸群只負責氣氛，但同樣是動物，因此也會回報邊界框給閃電安全區使用；
 *   與主角相同，一律由左往右移動並循環。
 * ========================================================================== */
(() => {
  const { TAU, clamp, damp, lerp, smooth, rand, css, hex, mixRGB } = SV;
  const { limb } = SV.rig;

  // ======================================================================
  // 鳥群：V 字隊形；天氣轉壞時加速離場，放晴後才再度出現
  // ======================================================================
  class BirdFlock {
    constructor(world) {
      this.world = world;
      this.x = world.view.W * 0.3;
      this.y = 0.3;
      this.v = 34;
      this.time = 0;
      this.birds = Array.from({ length: 9 }, (_, i) => {
        const rank = Math.ceil(i / 2);
        const side = i % 2 ? 1 : -1;
        return { dx: -rank * 15 + rand(-3, 3), dy: side * rank * 6.4 + rand(-2, 2), ph: rand(0, 1.2) + rank * 0.35, s: rand(0.85, 1.1) };
      });
      this.box = { x0: 0, x1: 0, y0: 0, y1: 0, v: 0, airborne: true };
    }
    update(dt, env) {
      const { view } = this.world;
      this.time += dt;
      const calm = env.overcast < 0.5 && env.rain < 0.15;
      this.v = damp(this.v, calm ? 34 : 88, 1, dt);
      this.x += this.v * dt;
      const span = view.W + 260;
      if (this.x > view.W + 130) {
        if (calm) {
          this.x -= span;
          this.y = rand(0.2, 0.5);
        } else this.x = view.W + 131; // 留在畫面右側外，等待放晴
      }
      this.py = view.horizon * this.y + Math.sin(this.time * 0.6) * 5;
      const b = this.box;
      b.x0 = this.x - 74;
      b.x1 = this.x + 10;
      b.y0 = this.py - 36;
      b.y1 = this.py + 36;
      b.v = this.v;
    }
    get onStage() {
      return this.box.x1 > 0 && this.box.x0 < this.world.view.W;
    }
    draw(ctx, env) {
      if (!this.onStage) return;
      ctx.strokeStyle = css(mixRGB([52, 40, 48], env.haze, 0.25));
      ctx.lineCap = 'round';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (const b of this.birds) {
        const x = this.x + b.dx;
        const y = this.py + b.dy + Math.sin(this.time * 1.4 + b.ph) * 1.4;
        const beat = Math.sin(this.time * 7.4 - b.ph * 2);
        const w = 6.4 * b.s;
        const up = beat * 3.6 * b.s;
        ctx.moveTo(x - w, y - up);
        ctx.quadraticCurveTo(x - w * 0.42, y - up * 0.5 - 2.2, x, y);
        ctx.quadraticCurveTo(x + w * 0.42, y - up * 0.5 - 2.2, x + w, y - up);
      }
      ctx.stroke();
    }
  }

  // ======================================================================
  // 地平線獸群：長頸鹿全年可見，牛羚大遷徙在濕季壯大
  // ======================================================================
  const NX = new Float32Array(3);
  const NY = new Float32Array(3);

  function giraffe(ctx, x, y, s, phase) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    const step = (o) => Math.sin(phase + o) * 6;
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    for (const [rx, o] of [[-14, 0], [-9, 2.6], [12, 1.5], [17, 4.1]]) {
      ctx.moveTo(rx, -50);
      ctx.lineTo(rx + step(o) * 0.35, -25);
      ctx.lineTo(rx + step(o), 0);
    }
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-21, -52);
    ctx.quadraticCurveTo(-21, -63, -10, -65);
    ctx.quadraticCurveTo(8, -68, 18, -74);
    ctx.quadraticCurveTo(26, -62, 21, -51);
    ctx.quadraticCurveTo(0, -43, -21, -52);
    ctx.fill();
    const nod = Math.sin(phase * 0.5) * 2;
    ctx.beginPath();
    NX[0] = 15; NY[0] = -66;
    NX[1] = 24; NY[1] = -88;
    NX[2] = 32 + nod; NY[2] = -110;
    limb(ctx, NX, NY, [7.4, 4.4, 3], 3);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(37 + nod, -111, 7, 3.1, 0.38, 0, TAU);
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(31 + nod, -112);
    ctx.lineTo(30 + nod, -119);
    ctx.moveTo(34 + nod, -112);
    ctx.lineTo(34 + nod, -119);
    ctx.moveTo(-20, -58);
    ctx.quadraticCurveTo(-26, -48, -24, -36);
    ctx.stroke();
    ctx.restore();
  }

  function wildebeest(ctx, x, y, s, phase) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    for (const [rx, o] of [[-12, 0], [-8, 2.7], [10, 1.5], [13, 4.2]]) {
      ctx.moveTo(rx, -18);
      ctx.lineTo(rx + Math.sin(phase + o) * 5, 0);
    }
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-17, -25);
    ctx.quadraticCurveTo(0, -31, 11, -38);
    ctx.quadraticCurveTo(21, -36, 27, -26);
    ctx.quadraticCurveTo(31, -20, 27, -17);
    ctx.quadraticCurveTo(21, -20, 17, -22);
    ctx.quadraticCurveTo(15, -14, 4, -14);
    ctx.quadraticCurveTo(-14, -13, -17, -25);
    ctx.fill();
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(18, -34);
    ctx.quadraticCurveTo(22, -42, 27, -37);
    ctx.moveTo(-17, -24);
    ctx.quadraticCurveTo(-22, -16, -20, -8);
    ctx.stroke();
    ctx.restore();
  }

  class FarHerd {
    /** @param {'giraffe'|'wildebeest'} kind */
    constructor(world, kind, count, at) {
      this.world = world;
      this.kind = kind;
      this.x = at;
      this.sx = at; // 套用視差後的畫面位置
      this.v = kind === 'giraffe' ? 6.4 : 9;
      this.time = rand(0, 9);
      this.alpha = kind === 'giraffe' ? 1 : 0;
      const gap = kind === 'giraffe' ? 34 : 16;
      this.width = gap * (count - 1);
      this.members = Array.from({ length: count }, (_, i) => ({
        dx: -i * gap + rand(-4, 4), dy: rand(-1.6, 3), s: (kind === 'giraffe' ? 0.47 : 0.44) * rand(0.86, 1.1), ph: rand(0, TAU),
      }));
      if (kind === 'giraffe') this.members[1].s *= 0.68; // 小長頸鹿
      this.box = { x0: 0, x1: 0, y0: 0, y1: 0, v: 0 };
    }
    update(dt, env) {
      const { view } = this.world;
      this.time += dt;
      const show = this.kind === 'giraffe' ? 1 : clamp(env.seasonBlend * 1.4 - 0.1, 0, 1);
      this.alpha = damp(this.alpha, show, 0.8, dt);
      this.x += this.v * (1 + env.storm * 0.8) * dt;
      const span = view.W + this.width + 90;
      if (this.x > view.W + this.width + 45) this.x -= span;
      this.y = view.horizon + 8;
      this.sx = this.x - view.parallax(-0.1); // 邊界框與繪製使用同一個畫面位置
      const h = this.kind === 'giraffe' ? 62 : 22;
      const b = this.box;
      b.x0 = this.sx - this.width - 18;
      b.x1 = this.sx + 24;
      b.y0 = this.y - h;
      b.y1 = this.y + 4;
      b.v = this.v;
    }
    get onStage() {
      return this.alpha > 0.03 && this.box.x1 > 0 && this.box.x0 < this.world.view.W;
    }
    draw(ctx, env) {
      if (!this.onStage) return;
      const tone = css(mixRGB(hex(this.kind === 'giraffe' ? '#8f6238' : '#4a3a34'), env.haze, 0.3));
      ctx.save();
      ctx.globalAlpha = this.alpha;
      ctx.fillStyle = tone;
      ctx.strokeStyle = tone;
      ctx.lineCap = 'round';
      const paint = this.kind === 'giraffe' ? giraffe : wildebeest;
      for (const m of this.members) paint(ctx, this.sx + m.dx, this.y + m.dy, m.s, this.time * lerp(2.2, 3.4, m.ph / TAU) + m.ph);
      ctx.restore();
    }
  }

  // ======================================================================
  // 牛椋鳥：停在大象背上啄食寄生蟲，受驚時飛起盤旋，平靜後再飛回來
  // ======================================================================
  class Oxpecker {
    constructor(host) {
      this.host = host;
      this.air = 0; // 0 停在背上 → 1 在空中盤旋
      this.time = rand(0, 9);
      this.perch = -14;
      // 登記成宿主的一部分：邊界框會把牠包含進去，盤旋時同樣受到閃電安全區保護
      this.xs = new Float32Array(1);
      this.ys = new Float32Array(1);
      this.pad = 16;
      host.rider = this;
      host.hull.push(this);
    }
    update(dt, env) {
      const { host } = this;
      this.time += dt;
      const upset = host.fear > 0.2 || env.storm > 0.6 || env.rain > 0.7 || host.state === 'bathe';
      this.air = clamp(this.air + (upset ? dt * 1.6 : -dt * 0.7), 0, 1);
      if (this.air === 0 && Math.random() < dt * 0.12) this.perch = rand(-34, 12);
      const k = smooth(0, 1, this.air);
      this.xs[0] = lerp(this.perch, 6 + Math.cos(this.time * 2.6) * 40, k);
      this.ys[0] = lerp(host.hy - 42, -150 + Math.sin(this.time * 5.2) * 6, k);
    }
    /** 以宿主的本地座標繪製 */
    paint(ctx) {
      const t = this.time;
      const k = this.air;
      const [x] = this.xs;
      const [y] = this.ys;
      const peck = k < 0.05 ? Math.max(0, Math.sin(t * 2.2)) * Math.max(0, Math.sin(t * 9)) * 0.7 : 0;
      ctx.save();
      ctx.translate(x, y);
      if (k > 0.05 && Math.sin(t * 2.6) > 0) ctx.scale(-1, 1);
      ctx.rotate(peck);
      ctx.fillStyle = '#5c4433';
      ctx.beginPath();
      ctx.ellipse(0, -3.4, 5, 2.7, -0.42, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(4, -6.2, 2.1, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#e0492f';
      ctx.beginPath();
      ctx.moveTo(5.6, -6.9);
      ctx.lineTo(9, -5.6);
      ctx.lineTo(5.6, -5.2);
      ctx.fill();
      ctx.fillStyle = '#ffd257';
      ctx.beginPath();
      ctx.arc(4.6, -6.6, 0.65, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = '#4a3628';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-4, -2.4);
      ctx.lineTo(-9.4, 0.6);
      ctx.stroke();
      if (k > 0.05) {
        const beat = Math.sin(t * 26) * 7;
        ctx.fillStyle = '#6e5340';
        ctx.beginPath();
        ctx.moveTo(1.5, -4.6);
        ctx.quadraticCurveTo(-2, -5 - beat, -7, -4 - beat * 1.3);
        ctx.quadraticCurveTo(-4, -2.6, -1.5, -2.8);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  SV.BirdFlock = BirdFlock;
  SV.FarHerd = FarHerd;
  SV.Oxpecker = Oxpecker;
})();
