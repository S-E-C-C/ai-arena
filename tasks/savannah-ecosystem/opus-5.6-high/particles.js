/* particles.js — 以 ObjectPool 為基礎的粒子系統，按種類分桶、批次繪製 */
'use strict';

/** 所有欄位在建構時就固定下來（單一 hidden class），之後只改值、不增減屬性。 */
class Particle {
  constructor() {
    this.x = 0; this.y = 0; this.vx = 0; this.vy = 0;
    this.life = 0; this.max = 1; this.size = 1; this.floor = 0;
    this.rot = 0; this.spin = 0; this.seed = 0; this.depth = 0; this.tone = 0;
  }
}

/**
 * 每種粒子的行為。update 回傳 false 代表粒子結束並歸還物件池。
 * draw 一次收到整桶粒子，盡量合併為少量 path 以減少 draw call。
 */
const PARTICLE_KINDS = {
  rain: {
    update(p, dt, world) {
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.y < p.floor) return true;
      const onWater = world.scenery.waterAt(p.x, p.floor);
      if (onWater) { if (Math.random() < 0.6) world.particles.ripple(p.x, p.floor, rand(8, 18)); }
      else if (Math.random() < 0.34 * world.quality) world.particles.splash(p.x, p.floor);
      return false;
    },
    draw(ctx, list, world) {
      const tint = world.palette.rgb.skyLow;
      for (let b = 0; b < 3; b++) {
        ctx.beginPath();
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          if (p.tone !== b) continue;
          const k = 0.014 + b * 0.006;
          ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * k, p.y - p.vy * k);
        }
        ctx.lineWidth = 1 + b * 0.75;
        ctx.strokeStyle = `rgba(${Math.min(255, tint[0] + 50) | 0},${Math.min(255, tint[1] + 58) | 0},${Math.min(255, tint[2] + 68) | 0},${0.3 + b * 0.13})`;
        ctx.stroke();
      }
    },
  },

  snow: {
    update(p, dt, world) {
      p.seed += dt;
      p.life -= dt;
      p.x += (p.vx + Math.sin(p.seed * 1.3) * 22 + world.weather.wind * 40) * dt;
      p.y += p.vy * dt;
      return p.life > 0 && p.y < p.floor;
    },
    draw(ctx, list) {
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.beginPath();
      for (let i = 0; i < list.length; i++) {
        const p = list[i], r = Math.max(0, p.size * Math.min(1, p.life, (p.max - p.life) * 2)); // 出生放大、退場縮小
        ctx.moveTo(p.x + r, p.y); ctx.arc(p.x, p.y, r, 0, TAU);
      }
      ctx.fill();
    },
  },

  splash: {
    update(p, dt) { p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 620 * dt; return p.life > 0 && p.y < p.floor + 1; },
    draw(ctx, list) {
      ctx.fillStyle = 'rgba(226,240,248,0.7)';
      ctx.beginPath();
      for (let i = 0; i < list.length; i++) { const p = list[i]; ctx.rect(p.x, p.y, p.size, p.size); }
      ctx.fill();
    },
  },

  ripple: {
    ground: true,
    update(p, dt) { p.life -= dt; return p.life > 0; },
    draw(ctx, list, world) {
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = world.palette.alpha('waterLight', 1);
      for (let i = 0; i < list.length; i++) {
        const p = list[i], t = 1 - p.life / p.max, r = p.size * (0.15 + t);
        ctx.globalAlpha = (1 - t) * 0.75;
        ctx.beginPath(); ctx.ellipse(p.x, p.y, r, r * 0.3, 0, 0, TAU); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    },
  },

  dust: {
    update(p, dt) { p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 1 - 1.4 * dt; p.vy *= 1 - 1.2 * dt; return p.life > 0; },
    draw(ctx, list, world) {
      ctx.fillStyle = world.palette.css.groundFar;
      for (let i = 0; i < list.length; i++) {
        const p = list[i], t = 1 - p.life / p.max;
        ctx.globalAlpha = (1 - t) * (1 - t) * 0.42;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (0.4 + t * 1.4), 0, TAU); ctx.fill();
      }
      ctx.globalAlpha = 1;
    },
  },

  /* 晴天空氣中的懸浮微粒：乾季是金色塵埃、濕季是花粉與絨毛 */
  mote: {
    update(p, dt, world) {
      p.life -= dt; p.seed += dt;
      p.x += (p.vx + world.weather.wind * 30) * dt;
      p.y += (p.vy + Math.sin(p.seed * 1.1) * 9) * dt;
      return p.life > 0;
    },
    draw(ctx, list, world) {
      ctx.fillStyle = world.palette.css.sun;
      for (let b = 0; b < 2; b++) {
        ctx.globalAlpha = b ? 0.75 : 0.4;
        ctx.beginPath();
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          if (p.tone !== b) continue;
          const r = p.size * Math.sin(Math.PI * clamp(p.life / p.max, 0, 1));
          ctx.moveTo(p.x + r, p.y); ctx.arc(p.x, p.y, r, 0, TAU);
        }
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    },
  },

  /* 象鼻噴水 */
  spray: {
    update(p, dt, world) {
      p.life -= dt; p.vy += 420 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.y >= p.floor) { if (Math.random() < 0.15) world.particles.ripple(p.x, p.floor, 8); return false; }
      return p.life > 0;
    },
    draw(ctx, list) {
      ctx.fillStyle = '#e2f4f8';
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        ctx.moveTo(p.x + p.size, p.y); ctx.arc(p.x, p.y, p.size, 0, TAU);
      }
      ctx.fill();
      ctx.globalAlpha = 1;
    },
  },

  /* 強風中的落葉、草屑 */
  leaf: {
    update(p, dt, world) {
      p.life -= dt; p.rot += p.spin * dt; p.seed += dt;
      p.vx = approach(p.vx, world.weather.wind * 420 + 40, 1.2, dt);
      p.vy += (Math.sin(p.seed * 3) * 60 + 14) * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      return p.life > 0 && p.y < p.floor && p.x < world.view.w + 260;
    },
    draw(ctx, list, world) { drawFlakes(ctx, list, world); },
  },

  /* 被龍捲風捲起的碎屑；軌道由 Tornado 控制，前後兩面分開繪製 */
  debris: {
    custom: true,
    update(p, dt, world) { return world.weather.tornado.updateDebris(p, dt); },
    draw() {},
  },

  spark: {
    update(p, dt) { p.life -= dt; p.vy += 500 * dt; p.x += p.vx * dt; p.y += p.vy * dt; return p.life > 0; },
    draw(ctx, list) {
      ctx.strokeStyle = 'rgba(236,226,255,0.95)'; ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < list.length; i++) { const p = list[i]; ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03); }
      ctx.stroke();
    },
  },
};

/** 葉片／碎屑共用：旋轉的菱形，三種色調各一個 path。side 供龍捲風篩選前後面。 */
function drawFlakes(ctx, list, world, side = 0) {
  const tones = [world.palette.css.soil, world.palette.css.grassLight, world.palette.css.canopyDark];
  for (let b = 0; b < 3; b++) {
    ctx.fillStyle = tones[b];
    ctx.beginPath();
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p.tone !== b || (side && p.depth * side < 0)) continue;
      const c = Math.cos(p.rot), s = Math.sin(p.rot), a = p.size * Math.min(1, p.life * 1.5), h = a * 0.42;
      ctx.moveTo(p.x + c * a, p.y + s * a);
      ctx.lineTo(p.x - s * h, p.y + c * h);
      ctx.lineTo(p.x - c * a, p.y - s * a);
      ctx.lineTo(p.x + s * h, p.y - c * h);
      ctx.closePath();
    }
    ctx.fill();
  }
}

class ParticleSystem {
  constructor(world, capacity = 2600) {
    this.world = world;
    this.pool = new ObjectPool(() => new Particle(), capacity);
    this.active = {};
    for (const k of Object.keys(PARTICLE_KINDS)) this.active[k] = [];
    this.names = Object.keys(PARTICLE_KINDS);
  }
  get count() { return this.pool.inUse; }

  /** 從池中借出一顆粒子；池空時回傳 null（硬上限，記憶體不會成長）。 */
  spawn(kind, x, y, vx, vy, life, size, floor = 1e9) {
    const p = this.pool.acquire();
    if (!p) return null;
    p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.life = p.max = life; p.size = size; p.floor = floor;
    p.rot = Math.random() * TAU; p.spin = rand(-7, 7); p.seed = Math.random() * 10; p.depth = 0; p.tone = (Math.random() * 3) | 0;
    this.active[kind].push(p);
    return p;
  }

  /**
   * 天氣切換時呼叫：把舊粒子的剩餘壽命壓到 seconds 秒以內。
   * 粒子會自然縮小淡出，然後走正常流程歸還物件池，畫面不會突然跳空。
   */
  retire(kind, seconds) {
    for (const p of this.active[kind]) if (p.life > seconds) p.life = rand(seconds * 0.3, seconds);
  }

  update(dt) {
    for (const name of this.names) {
      const list = this.active[name], kind = PARTICLE_KINDS[name];
      // 反向走訪 + swap-pop：O(1) 移除、不產生新陣列
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        if (kind.update(p, dt, this.world)) continue;
        const last = list.pop();
        if (i < list.length) list[i] = last;
        this.pool.release(p);
      }
    }
  }

  draw(ctx, ground) {
    for (const name of this.names) {
      const list = this.active[name], kind = PARTICLE_KINDS[name];
      if (list.length && !kind.custom && !!kind.ground === ground) kind.draw(ctx, list, this.world);
    }
  }

  /* ---- 常用的發射捷徑 ---- */
  splash(x, y) {
    for (let i = 0; i < 2; i++) this.spawn('splash', x, y - 1, rand(-60, 60), rand(-130, -60), 0.35, rand(1.5, 2.6), y);
  }
  ripple(x, y, size) { if (this.active.ripple.length < 90) this.spawn('ripple', x, y, 0, 0, rand(0.6, 1), size); }
  puff(x, y, size, vx = 0) { if (this.active.dust.length < 160) this.spawn('dust', x, y, vx + rand(-14, 14), rand(-22, -6), rand(0.6, 1.3), size); }
}
