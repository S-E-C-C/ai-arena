'use strict';
/* ==========================================================================
 * particles.js — 粒子系統
 *   ParticleLayer   一種粒子 = 一個 ObjectPool + 更新規則 + 批次繪製
 *   ParticleSystem  管理所有圖層，負責切換天氣時的回收與統計
 *
 * 回收規則：
 *   1. 粒子壽命結束或離開畫面 → 立即 release() 回池
 *   2. 天氣切換 → 不再使用的圖層進入 draining：0.9 秒內淡出，結束時 releaseAll()
 *   每一層容量固定，切換再多次也不會增加記憶體。
 * 效能：同色粒子合併成單一路徑，一次 stroke / fill 畫完；柔邊粒子使用預先畫好的貼圖。
 * ========================================================================== */
(() => {
  const { TAU, clamp, lerp, rand, damp, ObjectPool, Rng } = SV;

  const blank = () => ({
    _slot: 0, x: 0, y: 0, vx: 0, vy: 0, z: 0, r: 0, len: 0, t: 0, life: 1, a: 1, kind: 0, tier: 0,
    gy: 0, ph: 0, rot: 0, vr: 0, grow: 0, h: 0, ang: 0, rad: 0, mode: 0, tone: 0,
  });

  // ======================================================================
  // 圖層基底
  // ======================================================================
  class ParticleLayer {
    static DRAIN = 0.9;

    constructor(name, capacity) {
      this.name = name;
      this.pool = new ObjectPool(blank, capacity);
      this.fade = 1;
      this.draining = false;
    }
    get count() {
      return this.pool.active;
    }
    /** 取得一顆粒子並清掉上一輪殘值；池滿時回傳 null */
    spawn() {
      if (this.draining) return null;
      const p = this.pool.acquire();
      if (!p) return null;
      p.t = 0;
      p.life = 1;
      p.a = 1;
      p.vx = p.vy = p.rot = p.vr = p.grow = 0;
      p.kind = p.tier = p.mode = p.tone = 0;
      return p;
    }
    drain() {
      if (this.pool.active) this.draining = true;
    }
    resume() {
      this.draining = false;
    }
    update(dt, env) {
      this.fade = clamp(this.fade + (this.draining ? -dt : dt * 2) / ParticleLayer.DRAIN, 0, 1);
      if (this.draining && this.fade <= 0) {
        this.pool.releaseAll();
        this.draining = false;
        return;
      }
      const { items } = this.pool;
      for (let i = this.pool.active - 1; i >= 0; i--) {
        const p = items[i];
        p.t += dt;
        if (!this.step(p, dt, env)) this.pool.release(p);
      }
    }
  }

  // ======================================================================
  // 雨滴：三層遠近，落地後濺起水花並回收
  // ======================================================================
  const RAIN = [
    { v: 640, len: 11, w: 0.7, a: 0.34 },
    { v: 860, len: 18, w: 1.05, a: 0.46 },
    { v: 1120, len: 28, w: 1.5, a: 0.55 },
  ];
  class RainLayer extends ParticleLayer {
    constructor(sys) {
      super('雨滴', 1100);
      this.sys = sys;
    }
    /** 補到目標數量；每幀最多補 70 滴，雨勢因此是漸漸變大的 */
    fill(target, env, view) {
      const slant = -(90 + env.wind * 330);
      let need = Math.min(target - this.pool.active, 70);
      while (need-- > 0) {
        const p = this.spawn();
        if (!p) return;
        const k = Math.random();
        p.tier = k < 0.42 ? 0 : k < 0.78 ? 1 : 2;
        const T = RAIN[p.tier];
        p.vy = T.v * rand(0.92, 1.1);
        p.vx = slant * (0.7 + p.tier * 0.2);
        const depth = p.tier === 0 ? Math.random() * 0.4 : p.tier === 1 ? rand(0.2, 0.85) : rand(0.6, 1.12);
        p.gy = view.laneY(depth);
        p.y = rand(-60, -10);
        p.x = rand(-10, view.W + (-p.vx / p.vy) * view.H + 20);
      }
    }
    step(p, dt) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.y < p.gy) return p.x > -40;
      if (Math.random() < 0.55) this.sys.splash.burst(p.x, p.gy, p.tier);
      return false;
    }
    draw(ctx) {
      const { items, active } = this.pool;
      if (!active) return;
      ctx.lineCap = 'round';
      for (let tier = 0; tier < 3; tier++) {
        const T = RAIN[tier];
        ctx.strokeStyle = `rgba(214,228,244,${(T.a * this.fade).toFixed(3)})`;
        ctx.lineWidth = T.w;
        ctx.beginPath();
        for (let i = 0; i < active; i++) {
          const p = items[i];
          if (p.tier !== tier) continue;
          const k = T.len / p.vy;
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * k, p.y - T.len);
        }
        ctx.stroke();
      }
    }
  }

  // 雨滴落地的水花：小水環加上兩點飛沫
  class SplashLayer extends ParticleLayer {
    constructor() {
      super('水花', 240);
    }
    burst(x, y, tier) {
      const p = this.spawn();
      if (!p) return;
      p.x = x;
      p.y = y;
      p.r = 1.6 + tier * 1.3;
      p.life = 0.24;
    }
    step(p) {
      return p.t < p.life;
    }
    draw(ctx) {
      const { items, active } = this.pool;
      if (!active) return;
      ctx.strokeStyle = `rgba(222,234,246,${(0.5 * this.fade).toFixed(3)})`;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      for (let i = 0; i < active; i++) {
        const p = items[i];
        const k = p.t / p.life;
        const r = p.r * (0.5 + k * 1.4);
        ctx.moveTo(p.x + r, p.y);
        ctx.ellipse(p.x, p.y, r, r * 0.32, 0, 0, TAU);
        const up = p.r * 2.6 * k * (1 - k) * 2.4;
        ctx.moveTo(p.x - r * 0.7, p.y - up);
        ctx.lineTo(p.x - r * 0.85, p.y - up - 1.3);
        ctx.moveTo(p.x + r * 0.7, p.y - up * 0.8);
        ctx.lineTo(p.x + r * 0.85, p.y - up * 0.8 - 1.2);
      }
      ctx.stroke();
    }
  }

  // 水面漣漪（水塘與積水）
  class RippleLayer extends ParticleLayer {
    constructor() {
      super('漣漪', 90);
    }
    ring(x, y, r, life = 1.1) {
      const p = this.spawn();
      if (!p) return;
      p.x = x;
      p.y = y;
      p.r = r;
      p.life = life;
    }
    step(p) {
      return p.t < p.life;
    }
    draw(ctx) {
      const { items, active } = this.pool;
      if (!active) return;
      ctx.strokeStyle = '#f2f8ff';
      ctx.lineWidth = 0.9;
      for (let i = 0; i < active; i++) {
        const p = items[i];
        const k = p.t / p.life;
        ctx.globalAlpha = (1 - k) * 0.55 * this.fade;
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, p.r * (0.15 + k), p.r * (0.15 + k) * 0.28, 0, 0, TAU);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }

  // ======================================================================
  // 雪花：左右飄盪，近處的看得到六角晶形
  // ======================================================================
  class SnowLayer extends ParticleLayer {
    constructor() {
      super('雪花', 620);
      this.flake = SV.makeSprite(16, 16, 8, 8, 4, (g) => SV.paint.flake(g, 8));
    }
    /** 補到目標數量；first 為真時灑滿整個高度，剛開始下雪就不會只有上緣有雪花 */
    fill(target, env, view, first) {
      let need = Math.min(target - this.pool.active, first ? this.pool.capacity : 14);
      while (need-- > 0) {
        const p = this.spawn();
        if (!p) return;
        const k = Math.random();
        p.tier = k < 0.5 ? 0 : k < 0.86 ? 1 : 2;
        p.r = p.tier === 0 ? rand(0.8, 1.4) : p.tier === 1 ? rand(1.5, 2.3) : rand(3.4, 5.6);
        p.vy = lerp(26, 62, p.tier / 2) * rand(0.8, 1.25);
        p.ph = rand(0, TAU);
        p.rot = rand(0, TAU);
        p.vr = rand(-0.9, 0.9);
        p.gy = view.laneY(p.tier === 0 ? Math.random() * 0.5 : rand(0.3, 1.15));
        p.x = rand(-20, view.W * 1.2);
        p.y = first ? rand(-view.H * 0.4, view.horizon) : rand(-30, -8);
      }
    }
    step(p, dt, env) {
      p.x += (Math.sin(p.t * 1.7 + p.ph) * 15 - (20 + env.wind * 70 + env.gust * 14) * (0.6 + p.tier * 0.35)) * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      return p.y < p.gy && p.x > -24;
    }
    draw(ctx) {
      const { items, active } = this.pool;
      if (!active) return;
      ctx.fillStyle = `rgba(255,255,255,${(0.86 * this.fade).toFixed(3)})`;
      ctx.beginPath();
      for (let i = 0; i < active; i++) {
        const p = items[i];
        if (p.tier === 2) continue;
        ctx.moveTo(p.x + p.r, p.y);
        ctx.arc(p.x, p.y, p.r, 0, TAU);
      }
      ctx.fill();
      ctx.globalAlpha = 0.92 * this.fade;
      const img = this.flake.canvas;
      for (let i = 0; i < active; i++) {
        const p = items[i];
        if (p.tier !== 2) continue;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.drawImage(img, -p.r, -p.r, p.r * 2, p.r * 2);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }
  }

  // ======================================================================
  // 柔邊煙塵：揚塵、白霧、雪沫、焦煙
  // ======================================================================
  const PUFFS = ['214,178,124', '255,255,255', '236,243,252', '70,64,66', '176,150,108'];
  class PuffLayer extends ParticleLayer {
    constructor() {
      super('煙塵', 260);
      const rng = new Rng(31);
      this.sprites = PUFFS.map((rgb) => SV.makeSprite(64, 64, 32, 32, 1.5, (g) => SV.paint.puff(g, 32, rgb, rng)));
    }
    /** kind：0 沙塵、1 呼氣、2 雪沫、3 焦煙、4 龍捲風塵 */
    puff(kind, x, y, r, vx, vy, life, a) {
      const p = this.spawn();
      if (!p) return;
      p.kind = kind;
      p.x = x;
      p.y = y;
      p.r = r;
      p.vx = vx;
      p.vy = vy;
      p.life = life;
      p.a = a;
      p.grow = r * 1.5;
      p.rot = rand(0, TAU);
      p.vr = rand(-0.8, 0.8);
    }
    step(p, dt, env) {
      const drag = Math.exp(-1.6 * dt);
      p.vx = p.vx * drag - env.wind * 9 * dt;
      p.vy *= drag;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.r += p.grow * dt;
      p.rot += p.vr * dt;
      return p.t < p.life;
    }
    draw(ctx) {
      const { items, active } = this.pool;
      for (let i = 0; i < active; i++) {
        const p = items[i];
        const k = p.t / p.life;
        ctx.globalAlpha = p.a * Math.min(1, k * 6) * (1 - k) * (1 - k) * this.fade;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.drawImage(this.sprites[p.kind].canvas, -p.r, -p.r, p.r * 2, p.r * 2);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }
  }

  // ======================================================================
  // 拋射液滴：象鼻噴水、甩水、踩水；kind 1 為乾季的沙
  // ======================================================================
  const DROP_COLORS = ['rgba(226,240,252,.92)', 'rgba(222,186,128,.85)', 'rgba(255,255,255,.95)'];
  class DropLayer extends ParticleLayer {
    constructor() {
      super('液滴', 360);
    }
    toss(kind, x, y, vx, vy, r, gy) {
      const p = this.spawn();
      if (!p) return;
      p.kind = kind;
      p.x = x;
      p.y = y;
      p.vx = vx;
      p.vy = vy;
      p.r = r;
      p.gy = gy;
      p.life = 1.6;
    }
    step(p, dt) {
      p.vy += 330 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      return p.y < p.gy && p.t < p.life;
    }
    draw(ctx) {
      const { items, active } = this.pool;
      if (!active) return;
      ctx.lineCap = 'round';
      for (let kind = 0; kind < 3; kind++) {
        ctx.strokeStyle = DROP_COLORS[kind];
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        for (let i = 0; i < active; i++) {
          const p = items[i];
          if (p.kind !== kind) continue;
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * 0.018, p.y - p.vy * 0.018);
        }
        ctx.stroke();
      }
    }
  }

  // 落雷火星
  class EmberLayer extends ParticleLayer {
    constructor() {
      super('火星', 110);
    }
    burst(x, y, n) {
      for (let i = 0; i < n; i++) {
        const p = this.spawn();
        if (!p) return;
        const a = rand(-2.9, -0.24);
        const v = rand(40, 190);
        p.x = x;
        p.y = y;
        p.vx = Math.cos(a) * v;
        p.vy = Math.sin(a) * v;
        p.gy = y + rand(-2, 5);
        p.life = rand(0.45, 1.3);
      }
    }
    step(p, dt) {
      p.vy += 300 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.y > p.gy) {
        p.y = p.gy;
        p.vy *= -0.34;
        p.vx *= 0.6;
      }
      return p.t < p.life;
    }
    draw(ctx) {
      const { items, active } = this.pool;
      if (!active) return;
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < active; i++) {
        const p = items[i];
        const k = 1 - p.t / p.life;
        ctx.strokeStyle = `rgba(255,${(120 + 110 * k) | 0},${(40 + 90 * k) | 0},${(k * this.fade).toFixed(2)})`;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.022, p.y - p.vy * 0.022);
        ctx.stroke();
      }
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  // ======================================================================
  // 龍捲風捲起的碎屑：先貼地被吸入，沿漏斗盤旋上升，最後從頂端拋出
  // ======================================================================
  const LITTER = ['#c9a25a', '#8a6a34', '#6d7a35', '#4d3a26', '#e3c98c'];
  class DebrisLayer extends ParticleLayer {
    constructor() {
      super('碎屑', 380);
    }
    lift(tornado) {
      const p = this.spawn();
      if (!p) return;
      p.mode = 0;
      p.h = rand(0, 0.06);
      p.ang = rand(0, TAU);
      p.rad = rand(1.6, 5.2); // 相對於漏斗半徑的倍率，隨上升逐漸收斂
      p.ph = rand(0.6, 1.4);
      p.r = rand(1.1, 3.1);
      p.kind = Math.random() < 0.45 ? 0 : Math.random() < 0.6 ? 1 : 2; // 葉、草稈、砂礫
      p.tone = (Math.random() * LITTER.length) | 0;
      p.rot = rand(0, TAU);
      p.vr = rand(-9, 9);
      p.life = rand(3.2, 6);
      p.x = tornado.sx;
      p.y = tornado.y;
    }
    update(dt, env, tornado) {
      this.tornado = tornado;
      super.update(dt, env);
    }
    step(p, dt) {
      const T = this.tornado;
      p.rot += p.vr * dt;
      if (p.mode === 0) {
        if (!T || T.power < 0.12) {
          p.mode = 1; // 風勢消散，碎屑失去支撐而落下
          p.vx = -Math.sin(p.ang) * 70;
          p.vy = rand(-20, 40);
        } else {
          p.h += dt * (0.1 + p.h * 0.34) * p.ph;
          p.rad = damp(p.rad, 1.12, 1.2, dt);
          p.ang += dt * (7.4 - p.h * 3.4) * p.ph;
          const R = T.radiusAt(p.h) * p.rad;
          const x = T.centerAt(p.h) + Math.cos(p.ang) * R;
          const y = T.heightAt(p.h) + Math.sin(p.ang) * R * 0.24;
          p.vx = (x - p.x) / Math.max(dt, 0.008);
          p.vy = (y - p.y) / Math.max(dt, 0.008);
          p.x = x;
          p.y = y;
          p.z = Math.sin(p.ang); // 正值在漏斗前方、負值在後方
          if (p.h > 0.86) {
            p.mode = 1;
            p.vx = clamp(p.vx, -230, 230);
            p.vy = clamp(p.vy, -120, 40);
            p.t = 0;
            p.life = 2.6;
          }
          return true;
        }
      }
      p.vy += 95 * dt;
      p.vx *= Math.exp(-0.7 * dt);
      p.x += (p.vx + Math.sin(p.t * 5 + p.ang) * 18) * dt;
      p.y += p.vy * dt;
      return p.t < p.life;
    }
    /** front：true 畫漏斗前方的碎屑，false 畫後方的 */
    draw(ctx, front) {
      const { items, active } = this.pool;
      if (!active) return;
      ctx.globalAlpha = this.fade * (front ? 0.95 : 0.6);
      ctx.lineCap = 'round';
      for (let tone = 0; tone < LITTER.length; tone++) {
        ctx.fillStyle = LITTER[tone];
        ctx.strokeStyle = LITTER[tone];
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        for (let i = 0; i < active; i++) {
          const p = items[i];
          if (p.tone !== tone || p.kind === 1 || p.z > 0 !== front) continue;
          const r = p.r * (p.kind === 0 ? 1.25 : 0.62);
          ctx.moveTo(p.x + r, p.y);
          ctx.ellipse(p.x, p.y, r, r * (p.kind === 0 ? 0.42 + 0.3 * Math.sin(p.rot) : 0.8), p.rot, 0, TAU);
        }
        ctx.fill();
        ctx.beginPath();
        for (let i = 0; i < active; i++) {
          const p = items[i];
          if (p.tone !== tone || p.kind !== 1 || p.z > 0 !== front) continue;
          const c = Math.cos(p.rot) * p.r * 1.7;
          const s = Math.sin(p.rot) * p.r * 1.7;
          ctx.moveTo(p.x - c, p.y - s);
          ctx.lineTo(p.x + c, p.y + s);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }

  // ======================================================================
  // 晴天的空氣感：乾季為逆光浮塵，濕季為蝴蝶
  // ======================================================================
  const WINGS = ['#fff6d6', '#ffb84d', '#9fd3ff', '#ff9d86'];
  class MoteLayer extends ParticleLayer {
    constructor() {
      super('浮塵與蝶', 64);
    }
    mote(view, butterfly) {
      const p = this.spawn();
      if (!p) return;
      p.kind = butterfly ? 1 : 0;
      p.x = rand(0, view.W);
      p.y = butterfly ? view.laneY(rand(0.25, 0.95)) - rand(12, 46) : rand(view.horizon * 0.5, view.groundBottom - 20);
      p.r = butterfly ? rand(3.2, 5) : rand(0.8, 2.1);
      p.life = butterfly ? rand(9, 16) : rand(4, 9);
      p.ph = rand(0, TAU);
      p.tone = (Math.random() * WINGS.length) | 0;
      p.vx = butterfly ? rand(8, 22) : -rand(4, 14);
    }
    step(p, dt, env) {
      if (p.kind) {
        p.x += (p.vx + Math.sin(p.t * 1.3 + p.ph) * 26) * dt;
        p.y += (Math.sin(p.t * 2.9 + p.ph) * 22 + Math.cos(p.t * 0.8 + p.ph) * 9) * dt;
      } else {
        p.x += (p.vx - env.wind * 22 + Math.sin(p.t + p.ph) * 6) * dt;
        p.y += Math.sin(p.t * 0.8 + p.ph) * 5 * dt;
      }
      return p.t < p.life;
    }
    draw(ctx, env) {
      const { items, active } = this.pool;
      if (!active) return;
      for (let i = 0; i < active; i++) {
        const p = items[i];
        const k = p.t / p.life;
        const a = Math.min(1, k * 5, (1 - k) * 5) * this.fade;
        if (p.kind === 0) {
          ctx.globalAlpha = a * 0.6 * env.sun.a;
          ctx.fillStyle = '#ffe9b8';
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, TAU);
          ctx.fill();
          continue;
        }
        const flap = Math.abs(Math.sin(p.t * 13 + p.ph)) * 0.85 + 0.15;
        ctx.globalAlpha = a;
        ctx.fillStyle = WINGS[p.tone];
        ctx.beginPath();
        ctx.ellipse(p.x - 0.5, p.y - p.r * 0.5 * flap, p.r * 0.62, p.r * flap, -0.5, 0, TAU);
        ctx.ellipse(p.x - p.r * 0.5, p.y + 0.2, p.r * 0.42, p.r * 0.6 * flap, -0.9, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#3a2a1c';
        ctx.beginPath();
        ctx.ellipse(p.x + 0.3, p.y, p.r * 0.5, 0.65, 0.2, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  // ======================================================================
  // 地面印痕：腳印與雷擊焦痕（世界座標，會隨視差移動）
  // ======================================================================
  class PrintLayer extends ParticleLayer {
    constructor() {
      super('腳印', 300);
    }
    /** kind：0 雪地腳印、1 濕泥腳印、2 焦痕 */
    stamp(kind, x, y, z, r, life) {
      let p = this.spawn();
      if (!p) {
        // 池滿時沿用最舊的一枚，讓新足跡仍能出現
        const { items, active } = this.pool;
        p = items[0];
        for (let i = 1; i < active; i++) if (items[i].t / items[i].life > p.t / p.life) p = items[i];
        p.t = 0;
      }
      p.kind = kind;
      p.x = x;
      p.y = y;
      p.z = z;
      p.r = r;
      p.life = life;
    }
    step(p, dt, env) {
      if (p.kind === 0 && env.snowCover < 0.25) p.t += dt * 4; // 雪融時足跡加速消失
      return p.t < p.life;
    }
    draw(ctx, env, view) {
      const { items, active } = this.pool;
      for (let i = 0; i < active; i++) {
        const p = items[i];
        const k = 1 - p.t / p.life;
        const x = p.x - view.parallax(p.z);
        if (p.kind === 2) {
          ctx.globalAlpha = Math.min(1, k * 2) * 0.5;
          ctx.fillStyle = '#21160f';
        } else {
          ctx.globalAlpha = Math.min(1, k * 1.6) * (p.kind === 0 ? 0.55 * Math.min(1, env.snowCover * 1.6) : 0.3);
          ctx.fillStyle = p.kind === 0 ? '#7f97bd' : '#3f2a18';
        }
        ctx.beginPath();
        ctx.ellipse(x, p.y, p.r, p.r * (p.kind === 2 ? 0.26 : 0.42), 0, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  // ======================================================================
  // ParticleSystem
  // ======================================================================
  class ParticleSystem {
    constructor(view) {
      this.view = view;
      this.density = 1; // 由畫質調節器控制
      this.splash = new SplashLayer();
      this.rain = new RainLayer(this);
      this.ripple = new RippleLayer();
      this.snow = new SnowLayer();
      this.puff = new PuffLayer();
      this.drop = new DropLayer();
      this.ember = new EmberLayer();
      this.debris = new DebrisLayer();
      this.mote = new MoteLayer();
      this.print = new PrintLayer();
      this.layers = [this.rain, this.splash, this.ripple, this.snow, this.puff, this.drop, this.ember, this.debris, this.mote, this.print];
      this.capacity = this.layers.reduce((n, l) => n + l.pool.capacity, 0);
    }
    /** 依畫面面積與畫質換算粒子目標數量 */
    quota(n) {
      const area = clamp((this.view.W * this.view.H) / (1024 * 640), 0.5, 1.5);
      return Math.round(n * area * this.density);
    }
    get count() {
      let n = 0;
      for (const l of this.layers) n += l.pool.active;
      return n;
    }
    get recycled() {
      let n = 0;
      for (const l of this.layers) n += l.pool.recycled;
      return n;
    }
    /** 切換天氣：新天氣沒用到的圖層開始淡出回收，仍需要的圖層原地沿用 */
    switchTo(keep, previous) {
      for (const layer of previous) if (!keep.includes(layer)) layer.drain();
      for (const layer of keep) layer.resume();
    }
    update(dt, env, tornado) {
      for (const layer of this.layers) layer.update(dt, env, tornado);
    }
  }

  SV.ParticleSystem = ParticleSystem;
})();
