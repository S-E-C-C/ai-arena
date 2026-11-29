/* The Savannah: a self-contained Canvas ecosystem. No images or libraries required. */
(() => {
  'use strict';

  const W = 1200, H = 500, CYCLE = 60;
  // Keep round features and animal silhouettes proportional in panoramic embeds.
  let aspectFix = 1;
  const canvas = document.getElementById('world');
  const ctx = canvas.getContext('2d', { alpha: false });
  const $ = (id) => document.getElementById(id);
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (min, max) => min + Math.random() * (max - min);
  const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
  const color3 = (dry, wet, overcast, wetMix, shade) => {
    const parse = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
    const a = parse(dry), b = parse(wet), c = parse(overcast);
    return `rgb(${a.map((v, i) => Math.round(lerp(lerp(v, b[i], wetMix), c[i], shade))).join(',')})`;
  };
  function ellipse(x, y, rx, ry, fill, rotation = 0) {
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, rotation, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill();
  }
  function roundedRect(x, y, w, h, r, fill) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.fillStyle = fill; ctx.fill();
  }
  function seeded(seed) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; }

  class SeasonManager {
    constructor() { this.current = 'dry'; this.elapsed = 0; this.mix = 0; this.onChange = () => {}; }
    toggle() { this.current = this.current === 'dry' ? 'wet' : 'dry'; this.elapsed = 0; this.onChange(); }
    update(realDt, dt) {
      // The 60-second clock uses elapsed wall time, while the color transition is
      // eased independently. Returning from a background tab never resets animals.
      this.elapsed += realDt;
      if (this.elapsed >= CYCLE) {
        const cycles = Math.floor(this.elapsed / CYCLE);
        this.elapsed %= CYCLE;
        if (cycles % 2) { this.current = this.current === 'dry' ? 'wet' : 'dry'; this.onChange(); }
      }
      this.mix += ((this.current === 'wet' ? 1 : 0) - this.mix) * ease(0.65, dt);
    }
  }

  class ParticlePool {
    constructor(capacity) {
      this.free = []; this.active = [];
      for (let i = 0; i < capacity; i++) this.free.push({});
    }
    spawn(type, x, y, vx, vy, size, life, extra = 0) {
      const p = this.free.pop(); if (!p) return;
      p.type = type; p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.size = size;
      p.life = life; p.maxLife = life; p.extra = extra; p.phase = Math.random() * Math.PI * 2;
      this.active.push(p);
    }
    release(i) {
      const p = this.active[i], last = this.active.pop();
      if (i < this.active.length) this.active[i] = last;
      this.free.push(p);
    }
    clear() { while (this.active.length) this.free.push(this.active.pop()); }
    update(dt, tornadoX) {
      for (let i = this.active.length - 1; i >= 0; i--) {
        const p = this.active[i]; p.life -= dt;
        if (p.life <= 0) { this.release(i); continue; }
        if (p.type === 'snow') {
          p.phase += dt * 2; p.x += (p.vx + Math.sin(p.phase) * 12) * dt; p.y += p.vy * dt;
          if (p.y > H + 10 || p.x < -20 || p.x > W + 20) this.release(i);
        } else if (p.type === 'rain') {
          p.x += p.vx * dt; p.y += p.vy * dt;
          if (p.y >= p.extra) { p.type = 'splash'; p.life = p.maxLife = 0.24; p.y = p.extra; }
        } else if (p.type === 'debris') {
          p.phase += dt * p.vx; p.y -= p.vy * dt;
          p.x = tornadoX + Math.sin(p.phase) * (12 + (390 - p.y) * 0.34);
          if (p.y < 150) this.release(i);
        }
      }
    }
    draw() {
      ctx.save();
      for (const p of this.active) {
        if (p.type === 'rain') {
          ctx.strokeStyle = 'rgba(225,239,227,.64)'; ctx.lineWidth = p.size; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * .025, p.y - p.vy * .025); ctx.stroke();
        } else if (p.type === 'snow') {
          ctx.fillStyle = `rgba(255,255,244,${Math.min(.9, p.life)})`; ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
        } else if (p.type === 'splash') {
          ctx.strokeStyle = `rgba(225,241,222,${p.life / p.maxLife * .5})`; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(p.x, p.y, (1 - p.life / p.maxLife) * 7 + 1, 2, 0, Math.PI, Math.PI * 2); ctx.stroke();
        } else {
          ctx.fillStyle = p.extra ? 'rgba(91,100,67,.65)' : 'rgba(225,206,155,.7)';
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.phase); ctx.fillRect(-p.size, -p.size * .35, p.size * 2, p.size * .7); ctx.restore();
        }
      }
      ctx.restore();
    }
  }

  const WEATHER = {
    sunny: { label: 'Sunny', shade: 0, speed: 1 },
    rain: { label: 'Rain', shade: .32, speed: .91 },
    heavy: { label: 'Heavy rain', shade: .52, speed: .72 },
    snow: { label: 'Snow', shade: .3, speed: .75 },
    thunder: { label: 'Thunderstorm', shade: .68, speed: .65 },
    tornado: { label: 'Tornado', shade: .58, speed: .59 }
  };

  class WeatherManager {
    constructor(pool) { this.pool = pool; this.key = 'sunny'; this.shade = 0; this.water = .08; this.spawnCarry = 0; this.tornadoX = 875; this.bolt = null; this.boltTimer = rand(2.5, 4.5); }
    set(key) {
      if (!WEATHER[key] || key === this.key) return;
      this.key = key;
      // Return every old-weather particle to the fixed pool immediately.
      this.pool.clear(); this.spawnCarry = 0; this.bolt = null; this.boltTimer = rand(1.5, 3);
    }
    update(dt, animals) {
      this.shade += (WEATHER[this.key].shade - this.shade) * ease(1.2, dt);
      const rainy = this.key === 'rain' || this.key === 'heavy' || this.key === 'thunder';
      this.water = clamp(this.water + (rainy ? .035 : -.006) * dt, 0, 1);
      if (this.key === 'tornado') {
        // Pursue the nearest visible animal, with a bounded speed that is slower
        // than normal walking. This changes position, never an animal's position.
        let closest = null, distance = Infinity;
        for (const animal of animals) {
          if (animal.x < -60 || animal.x > W + 60) continue;
          const d = Math.abs(animal.x - this.tornadoX);
          if (d < distance) { closest = animal; distance = d; }
        }
        if (closest) this.tornadoX += clamp(closest.x - this.tornadoX, -5 * dt, 5 * dt);
        this.tornadoX = clamp(this.tornadoX, 45, W - 45);
      }
      const rate = { sunny: 0, rain: 75, heavy: 180, snow: 34, thunder: 145, tornado: 35 }[this.key];
      this.spawnCarry += rate * dt;
      const count = Math.min(25, Math.floor(this.spawnCarry)); this.spawnCarry -= count;
      for (let i = 0; i < count; i++) {
        if (rainy) this.pool.spawn('rain', rand(-80, W + 120), rand(-70, -5), -100, rand(560, 800), rand(.7, 1.3), 3, rand(315, 510));
        else if (this.key === 'snow') this.pool.spawn('snow', rand(-30, W + 30), rand(-40, -5), -12, rand(35, 75), rand(1.5, 3.5), 16);
        else if (this.key === 'tornado') this.pool.spawn('debris', this.tornadoX, rand(345, 400), rand(3, 7), rand(25, 60), rand(1.5, 4), rand(2.5, 5), Math.random() > .5 ? 1 : 0);
      }
      this.pool.update(dt, this.tornadoX);
      if (this.key === 'thunder') {
        this.boltTimer -= dt;
        if (this.boltTimer <= 0) {
          const x = this.safeStrikeX(animals);
          if (x !== null) this.bolt = { x, life: .17, offsets: Array.from({ length: 9 }, (_, i) => i === 0 || i === 8 ? 0 : rand(-11, 11)) };
          this.boltTimer = rand(2.8, 5.5);
        }
      }
      if (this.bolt) {
        this.bolt.life -= dt;
        // Recheck every frame as animals move; discard a bolt before it can
        // overlap a newly occupied safety interval, including glow and zigzags.
        if (this.bolt.life <= 0 || animals.some(a => Math.abs(a.x - this.bolt.x) < a.safeRadius() + 30)) this.bolt = null;
      }
    }
    safeStrikeX(animals) {
      // Project each animal's current full width onto the x axis and enlarge it
      // for the bolt's zigzag and glow. Subtract the merged exclusions from the
      // viewport, then choose uniformly from the remaining safe intervals.
      const blocked = animals.map(a => [a.x - a.safeRadius() - 30, a.x + a.safeRadius() + 30])
        .filter(([l, r]) => r > 25 && l < W - 25).sort((a, b) => a[0] - b[0]);
      const safe = []; let cursor = 25;
      for (const [l, r] of blocked) {
        if (l > cursor) safe.push([cursor, Math.min(l, W - 25)]);
        cursor = Math.max(cursor, r);
        if (cursor >= W - 25) break;
      }
      if (cursor < W - 25) safe.push([cursor, W - 25]);
      const usable = safe.filter(([l, r]) => r - l > 2);
      let total = usable.reduce((sum, [l, r]) => sum + r - l, 0);
      if (!total) return null;
      let pick = Math.random() * total;
      for (const [l, r] of usable) { if (pick <= r - l) return l + pick; pick -= r - l; }
      return null;
    }
    drawBolt() {
      if (!this.bolt) return;
      ctx.save(); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      const drawPath = () => { ctx.beginPath(); this.bolt.offsets.forEach((offset, i) => { const y = 20 + i * 39; if (!i) ctx.moveTo(this.bolt.x + offset, y); else ctx.lineTo(this.bolt.x + offset, y); }); };
      drawPath(); ctx.strokeStyle = 'rgba(255,245,201,.26)'; ctx.lineWidth = 15; ctx.stroke();
      drawPath(); ctx.strokeStyle = '#fffbe5'; ctx.lineWidth = 3; ctx.stroke(); ctx.restore();
    }
  }

  class Animal {
    constructor(x, y, scale, baseSpeed, phase) {
      this.x = x; this.y = y; this.scale = scale; this.baseSpeed = baseSpeed; this.phase = phase;
      this.state = 'walk'; this.stateLeft = rand(3, 8); this.stateDuration = this.stateLeft; this.speedFactor = 1; this.leader = null; this.gap = 90;
    }
    safeRadius() { return 65 * this.scale * aspectFix; }
    chooseState(season, weather) { this.setState('walk', rand(4, 9)); }
    setState(state, duration) { this.state = state; this.stateLeft = duration; this.stateDuration = duration; }
    stateSpeed() { return 1; }
    update(dt, season, weather) {
      this.stateLeft -= dt;
      if (this.stateLeft <= 0) this.chooseState(season, weather);
      const seasonPace = lerp(.82, 1.18, season.mix);
      const target = seasonPace * WEATHER[weather.key].speed * this.stateSpeed();
      this.speedFactor += (target - this.speedFactor) * ease(1.4, dt);
      let movement = this.baseSpeed * Math.max(.12, this.speedFactor);
      if (this.leader) {
        const track = W + 240;
        // Signed distance on a looping track lets followers recover even after
        // briefly passing the leader. Dry-season herds stay more tightly grouped.
        const distance = ((this.leader.x - this.x + track * 1.5) % track) - track / 2;
        const leaderPace = this.leader.baseSpeed * Math.max(.12, this.leader.speedFactor);
        const followPace = clamp(leaderPace + (distance - this.gap) * .1, this.baseSpeed * .12, this.baseSpeed * 1.65);
        movement = lerp(movement, followPace, lerp(.9, .45, season.mix));
      }
      this.x += movement * dt;
      if (this.x > W + 120) this.x = -120 + (this.x - W - 120);
      this.phase += dt * (1.7 + this.speedFactor * 2.8);
    }
    shadow(rx, alpha = .14) { ellipse(0, 2, rx, 5, `rgba(64,65,43,${alpha})`); }
  }

  class Lion extends Animal {
    constructor(x, y, scale, male, phase) { super(x, y, scale, 11, phase); this.male = male; }
    safeRadius() { return 62 * this.scale * aspectFix; }
    chooseState(season, weather) {
      const roll = Math.random();
      if (roll < .30 + (1 - season.mix) * .18) this.setState('rest', rand(2.5, 4.5));
      else if (roll < .7) this.setState('patrol', rand(3, 6));
      else this.setState('walk', rand(5, 9));
    }
    stateSpeed() { return this.state === 'rest' ? .15 : this.state === 'patrol' ? .6 : 1; }
    draw() {
      ctx.save(); ctx.translate(this.x, this.y); ctx.scale(this.scale * aspectFix, this.scale); this.shadow(38);
      const gait = Math.sin(this.phase) * (this.state === 'rest' ? 1 : 4);
      ctx.lineCap = 'round'; ctx.strokeStyle = '#ae7e4d'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-32, -25); ctx.bezierCurveTo(-47, -20, -45, -7, -52, -10 + Math.sin(this.phase * .7) * 3); ctx.stroke();
      ellipse(-52, -10 + Math.sin(this.phase * .7) * 3, 3.3, 5, '#79573a', -.4);
      const body = this.male ? '#c89a61' : '#d8ae75', leg = this.male ? '#b98b54' : '#c79a60';
      roundedRect(-28 + gait * .4, -21, 9, 21, 4, leg); roundedRect(9 - gait * .4, -22, 9, 22, 4, leg);
      ellipse(-6, -24, 31, 16, body); ellipse(-23, -24, 13, 14, body);
      roundedRect(-24 - gait * .45, -20, 9, 20, 4, body); roundedRect(9 + gait * .45, -20, 9, 20, 4, body);
      if (this.male) {
        ctx.beginPath(); for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2, r = i % 2 ? 18 : 20; const px = 22 + Math.cos(a) * r, py = -27 + Math.sin(a) * r; if (!i) ctx.moveTo(px, py); else ctx.lineTo(px, py); } ctx.closePath(); ctx.fillStyle = '#9d693f'; ctx.fill();
        ellipse(22, -27, 14, 16, '#b07a49');
      }
      ellipse(34, -28, 12, 11, body); ellipse(31, -38, 4, 4, body); ellipse(32, -38, 2, 2, '#95683f');
      ellipse(43, -24, 7, 5, '#e4c492'); ellipse(48, -27, 2.5, 2, '#735337'); ellipse(38, -30, 1.4, 1.5, '#3d3d30');
      ctx.strokeStyle = 'rgba(105,74,45,.45)'; ctx.lineWidth = .8; ctx.beginPath(); ctx.moveTo(42, -21); ctx.lineTo(46, -21); ctx.stroke();
      ctx.restore();
    }
  }

  class Elephant extends Animal {
    constructor(x, y, scale, phase) { super(x, y, scale, 8, phase); }
    safeRadius() { return 70 * this.scale * aspectFix; }
    chooseState(season, weather) {
      const roll = Math.random();
      if (roll < .3 + season.mix * .15) this.setState('drink', rand(3, 5));
      else if (roll < .48 + season.mix * .15) this.setState('trumpet', rand(2, 3.5));
      else this.setState('walk', rand(5, 10));
    }
    stateSpeed() { return this.state === 'drink' ? .28 : this.state === 'trumpet' ? .55 : 1; }
    draw() {
      ctx.save(); ctx.translate(this.x, this.y); ctx.scale(this.scale * aspectFix, this.scale); this.shadow(47);
      const gait = Math.sin(this.phase * .7) * (this.state === 'drink' ? 1 : 3.5);
      ctx.strokeStyle = '#747d6e'; ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(-41, -39); ctx.quadraticCurveTo(-53, -27, -51, -17 + Math.sin(this.phase) * 2); ctx.stroke(); ellipse(-51, -16 + Math.sin(this.phase) * 2, 2, 4, '#687266');
      roundedRect(-31 + gait * .4, -29, 13, 29, 4, '#758173'); roundedRect(10 - gait * .4, -28, 13, 28, 4, '#758173');
      ellipse(-8, -38, 42, 27, '#929a89'); ellipse(-16, -45, 30, 18, 'rgba(185,190,168,.17)');
      roundedRect(-29 - gait * .4, -24, 14, 24, 4, '#8b9584'); roundedRect(10 + gait * .4, -25, 14, 25, 4, '#8b9584');
      ctx.strokeStyle = 'rgba(226,221,190,.55)'; ctx.lineWidth = 1.2; [-26, -20, 13, 19].forEach(x => { ctx.beginPath(); ctx.moveTo(x, -2); ctx.lineTo(x + 2, -2); ctx.stroke(); });
      ellipse(29, -42, 20, 21, '#939d8b');
      ctx.strokeStyle = '#8c9685'; ctx.lineWidth = 11; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(43, -42);
      if (this.state === 'trumpet') ctx.bezierCurveTo(52, -33, 61, -48, 61, -60);
      else if (this.state === 'drink') ctx.bezierCurveTo(48, -27, 46, -5, 59, -3);
      else ctx.bezierCurveTo(49, -31, 47, -10, 57, -11);
      ctx.stroke();
      ellipse(18, -41, 15, 21, '#818c7c', -.18); ellipse(16, -43, 10, 15, 'rgba(177,184,165,.18)', -.18);
      ctx.strokeStyle = '#eee5c7'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(39, -29); ctx.quadraticCurveTo(48, -22, 51, -30); ctx.stroke();
      ellipse(37, -44, 1.7, 1.8, '#414a3d'); ctx.strokeStyle = 'rgba(69,83,70,.28)'; ctx.lineWidth = .8; ctx.beginPath(); ctx.moveTo(4, -50); ctx.quadraticCurveTo(0, -35, 5, -29); ctx.stroke();
      ctx.restore();
    }
  }

  class Leopard extends Animal {
    constructor(x, y, scale, phase) { super(x, y, scale, 22, phase); this.climbOffset = 0; }
    safeRadius() { return 62 * this.scale * aspectFix; }
    chooseState(season, weather) {
      const nearTree = [145, 510, 1045].some(x => Math.abs(x - this.x) < 70);
      const roll = Math.random();
      if (nearTree && roll < .38 && weather.key !== 'tornado') this.setState('climb', rand(3.5, 5));
      else if (roll < .55) this.setState('stalk', rand(3, 6));
      else if (roll < .75 + season.mix * .1) this.setState('dash', rand(1.5, 3));
      else this.setState('walk', rand(3, 6));
    }
    stateSpeed() { return this.state === 'climb' ? .25 : this.state === 'stalk' ? .65 : this.state === 'dash' ? 1.45 : 1; }
    update(dt, season, weather) {
      super.update(dt, season, weather);
      const progress = 1 - this.stateLeft / this.stateDuration;
      const target = this.state === 'climb' ? -Math.sin(clamp(progress, 0, 1) * Math.PI) * 45 : 0;
      this.climbOffset += (target - this.climbOffset) * ease(5, dt);
    }
    draw() {
      ctx.save(); ctx.translate(this.x, this.y + this.climbOffset); ctx.scale(this.scale * aspectFix, this.scale); this.shadow(34, this.climbOffset < -5 ? .06 : .13);
      const gait = Math.sin(this.phase * 1.15) * 4;
      ctx.strokeStyle = '#c79a59'; ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(-28, -22); ctx.bezierCurveTo(-43, -22, -44, -2, -57, -9); ctx.stroke();
      ctx.strokeStyle = '#69543a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-49, -7); ctx.lineTo(-53, -8); ctx.moveTo(-43, -7); ctx.lineTo(-46, -6); ctx.stroke();
      roundedRect(-23 + gait * .4, -18, 6, 18, 3, '#b8884f'); roundedRect(9 - gait * .4, -18, 6, 18, 3, '#b8884f');
      ellipse(-4, -23, 29, 12, '#d5aa6b'); ellipse(-22, -22, 10, 10, '#d5aa6b');
      roundedRect(-21 - gait * .4, -17, 6, 17, 3, '#d5aa6b'); roundedRect(10 + gait * .4, -18, 6, 18, 3, '#d5aa6b');
      ellipse(28, -26, 10, 9, '#d5aa6b'); ellipse(25, -34, 3.3, 3.5, '#a8794d'); ellipse(32, -33, 3, 3, '#a8794d'); ellipse(36, -23, 6, 4, '#ead1a1'); ellipse(40, -25, 1.8, 1.4, '#554a35'); ellipse(32, -28, 1.2, 1.3, '#463f30');
      ctx.fillStyle = '#7e6241'; const spots = [[-25,-25],[-20,-30],[-16,-20],[-12,-27],[-8,-32],[-4,-23],[1,-29],[6,-20],[9,-26],[15,-23],[-22,-17],[-10,-17],[2,-17],[19,-26],[25,-24]];
      for (const [x, y] of spots) { ctx.beginPath(); ctx.ellipse(x, y, 1.8, 1.2, .4, 0, Math.PI * 2); ctx.fill(); }
      ctx.restore();
    }
  }

  class Landscape {
    constructor() {
      const random = seeded(731984);
      this.grass = Array.from({ length: 220 }, () => ({ x: random() * W, y: 320 + random() * 185, h: 3 + random() * 9, lean: random() * 4 + 1, phase: random() * 6.28, tone: random() }));
      this.grain = Array.from({ length: 75 }, () => ({ x: random() * W, y: 330 + random() * 170, w: 2 + random() * 9 }));
    }
    cloud(x, y, scale, alpha, color) {
      ctx.save(); ctx.globalAlpha = alpha; ctx.fillStyle = color;
      ellipse(x, y, 67 * scale, 12 * scale, color); ellipse(x - 28 * scale, y - 5 * scale, 30 * scale, 12 * scale, color);
      ellipse(x + 11 * scale, y - 10 * scale, 35 * scale, 17 * scale, color); ellipse(x + 42 * scale, y - 3 * scale, 24 * scale, 10 * scale, color); ctx.restore();
    }
    acacia(x, y, scale, wet, shade, time) {
      ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
      const bark = color3('#716e4e', '#576c4e', '#586158', wet, shade * .7);
      const leaf = color3('#7b8656', '#627e52', '#606d59', wet, shade * .65);
      const leafLight = color3('#92975f', '#81945d', '#7c886b', wet, shade * .6);
      ctx.fillStyle = bark; ctx.beginPath(); ctx.moveTo(-12, 3); ctx.bezierCurveTo(-4, -20, -7, -60, -5, -99); ctx.lineTo(4, -128); ctx.lineTo(10, -127); ctx.lineTo(7, -96); ctx.bezierCurveTo(9, -53, 4, -22, 14, 3); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = bark; ctx.lineCap = 'round'; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(1, -83); ctx.quadraticCurveTo(-23, -111, -76, -130); ctx.moveTo(2, -101); ctx.quadraticCurveTo(36, -126, 80, -135); ctx.moveTo(4, -111); ctx.lineTo(-24, -143); ctx.stroke();
      const sway = Math.sin(time * .35 + x) * 1.5;
      const clusters = [[-81,-132,34,11],[-58,-142,43,15],[-24,-151,39,16],[14,-153,45,17],[52,-146,41,15],[81,-136,33,11],[0,-137,73,13]];
      for (const [cx, cy, rx, ry] of clusters) ellipse(cx + sway, cy, rx, ry, leaf);
      ctx.globalAlpha = .48;
      for (const [cx, cy, rx, ry] of clusters.slice(0, 6)) ellipse(cx + sway - 4, cy - ry * .55, rx * .7, ry * .38, leafLight);
      ctx.globalAlpha = .3; ctx.strokeStyle = leafLight; ctx.lineWidth = 1;
      for (let i = 0; i < 28; i++) { const gx = ((i * 37) % 164) - 82, gy = -139 - ((i * 17) % 16); ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx + 5, gy - 1); ctx.stroke(); }
      ctx.restore();
    }
    distantTree(x, y, s, fill) {
      ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.fillStyle = fill; ctx.fillRect(-2, -25, 4, 25);
      ellipse(-12, -28, 17, 4, fill); ellipse(0, -31, 19, 6, fill); ellipse(14, -28, 15, 4, fill); ctx.restore();
    }
    grassLayer(front, time, wet, shade) {
      ctx.save(); ctx.lineCap = 'round'; ctx.lineWidth = 1.15;
      const dark = color3('#a49a62', '#78945d', '#74856a', wet, shade * .55);
      const light = color3('#dbc58a', '#b5c28b', '#b3bc9d', wet, shade * .45);
      for (const g of this.grass) {
        if ((g.y > 440) !== front) continue;
        const sway = Math.sin(time * 1.1 + g.phase) * (1.4 + shade * 1.5);
        ctx.strokeStyle = g.tone > .5 ? dark : light; ctx.globalAlpha = .38 + g.tone * .28;
        ctx.beginPath(); ctx.moveTo(g.x, g.y); ctx.quadraticCurveTo(g.x - g.lean * .25 + sway, g.y - g.h * .5, g.x - g.lean + sway, g.y - g.h);
        ctx.moveTo(g.x, g.y); ctx.quadraticCurveTo(g.x + 2 + sway, g.y - g.h * .4, g.x + g.lean + sway, g.y - g.h * .75); ctx.stroke();
      }
      ctx.restore();
    }
    foregroundPlants(time, wet, shade) {
      ctx.save(); ctx.lineCap = 'round';
      const stem = color3('#8d9560', '#6d8957', '#70816b', wet, shade * .5);
      const seed = color3('#d4b36e', '#b0ba78', '#aab393', wet, shade * .45);
      for (const [x, y, size] of [[30, 493, 1.2], [80, 487, .8], [150, 499, 1], [486, 495, .72], [706, 499, .8], [960, 496, .75], [1135, 492, 1.1], [1190, 498, 1.3]]) {
        const sway = Math.sin(time * .9 + x) * 2;
        ctx.strokeStyle = stem; ctx.lineWidth = 1.7 * size; ctx.globalAlpha = .66;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x - 5 * size + sway, y - 15 * size, x - 11 * size + sway, y - 22 * size);
        ctx.moveTo(x, y); ctx.quadraticCurveTo(x + 4 * size + sway, y - 18 * size, x + 10 * size + sway, y - 28 * size);
        ctx.moveTo(x, y); ctx.quadraticCurveTo(x + sway, y - 16 * size, x + 2 * size + sway, y - 32 * size); ctx.stroke();
        ctx.globalAlpha = .72; ellipse(x + 2 * size + sway, y - 33 * size, 2.1 * size, 4 * size, seed, .3);
      }
      ctx.restore();
    }
    tornado(x, time) {
      ctx.save();
      const wobble = Math.sin(time * 1.8) * 5;
      const funnel = ctx.createLinearGradient(x - 70, 0, x + 70, 0);
      funnel.addColorStop(0, 'rgba(120,129,107,.06)'); funnel.addColorStop(.45, 'rgba(119,129,111,.48)'); funnel.addColorStop(1, 'rgba(220,219,187,.15)');
      ctx.fillStyle = funnel; ctx.beginPath(); ctx.moveTo(x - 76 + wobble, 177); ctx.bezierCurveTo(x - 59, 230, x - 32, 298, x - 9, 384); ctx.quadraticCurveTo(x + 1, 398, x + 12, 384); ctx.bezierCurveTo(x + 19, 305, x + 54, 230, x + 76 + wobble, 177); ctx.closePath(); ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(228,224,197,.34)';
      for (let i = 0; i < 9; i++) { const y = 190 + i * 22, width = 70 - i * 7; ctx.beginPath(); ctx.ellipse(x + Math.sin(time * 2 + i) * 5, y, Math.max(width, 8), 7 + (8 - i) * .55, 0, .1, Math.PI * 1.8); ctx.stroke(); }
      ellipse(x, 391, 36, 7, 'rgba(178,170,133,.25)'); ctx.restore();
    }
    draw(time, season, weather, animals, particles) {
      const wet = season.mix, shade = weather.shade;
      const skyTop = color3('#eac184', '#a9c5b4', '#9baaa0', wet, shade);
      const skyBottom = color3('#f6dfab', '#e0e6c1', '#c7cbb0', wet, shade);
      const gradient = ctx.createLinearGradient(0, 0, 0, 340); gradient.addColorStop(0, skyTop); gradient.addColorStop(1, skyBottom); ctx.fillStyle = gradient; ctx.fillRect(0, 0, W, H);
      // Sun and cloud layers drift at different speeds to give the landscape depth.
      const sunAlpha = clamp(1 - shade * 1.35, .15, 1);
      ctx.save(); ctx.globalAlpha = sunAlpha * .16; ellipse(924, 90, 83 * aspectFix, 83, '#fff2c7'); ctx.globalAlpha = sunAlpha * .30; ellipse(924, 90, 63 * aspectFix, 63, '#fff2c7'); ctx.globalAlpha = sunAlpha * .88; ellipse(924, 90, 45 * aspectFix, 45, '#fff0c0'); ctx.restore();
      const cloudColor = shade > .35 ? '#d9dfcf' : '#fff2d1';
      this.cloud((225 + time * 2.2) % 1500 - 100, 85, 1.15, .30 + shade * .22, cloudColor);
      this.cloud((686 + time * 1.2) % 1500 - 100, 150, .72, .27 + shade * .18, cloudColor);
      this.cloud((1130 + time * 1.6) % 1500 - 100, 68, .92, .19 + shade * .25, cloudColor);
      if (shade > .15) { this.cloud(380, 33, 1.65, shade * .3, '#829487'); this.cloud(990, 30, 1.6, shade * .26, '#829487'); }
      const far = color3('#c8b88b', '#a7bea1', '#99a69a', wet, shade * .8);
      ctx.fillStyle = far; ctx.beginPath(); ctx.moveTo(0, 290); ctx.quadraticCurveTo(105, 248, 205, 275); ctx.quadraticCurveTo(320, 230, 410, 267); ctx.quadraticCurveTo(493, 220, 588, 270); ctx.quadraticCurveTo(689, 229, 782, 272); ctx.quadraticCurveTo(883, 235, 966, 265); ctx.quadraticCurveTo(1075, 224, 1200, 266); ctx.lineTo(1200, 340); ctx.lineTo(0, 340); ctx.fill();
      const middle = color3('#b9ad7a', '#91a886', '#899b88', wet, shade * .7);
      ctx.fillStyle = middle; ctx.beginPath(); ctx.moveTo(0, 302); ctx.quadraticCurveTo(149, 276, 282, 302); ctx.quadraticCurveTo(401, 280, 540, 303); ctx.quadraticCurveTo(661, 274, 804, 302); ctx.quadraticCurveTo(958, 277, 1200, 300); ctx.lineTo(1200, 350); ctx.lineTo(0, 350); ctx.fill();
      const distant = color3('#919669', '#728e6c', '#748779', wet, shade * .5);
      [[42,305,.6],[362,307,.5],[570,303,.58],[728,304,.5],[834,306,.7],[1157,304,.5]].forEach(t => this.distantTree(t[0], t[1], t[2], distant));
      const earth = color3('#c6b47c', '#a7b983', '#a3af91', wet, shade * .65);
      ctx.fillStyle = earth; ctx.beginPath(); ctx.moveTo(0, 321); ctx.bezierCurveTo(210, 309, 355, 327, 548, 318); ctx.bezierCurveTo(795, 307, 955, 329, 1200, 316); ctx.lineTo(1200, 500); ctx.lineTo(0, 500); ctx.fill();
      ctx.fillStyle = color3('#cdbb84', '#b0bf8b', '#a9b397', wet, shade * .65); ctx.beginPath(); ctx.moveTo(0, 388); ctx.bezierCurveTo(215, 362, 344, 401, 578, 380); ctx.bezierCurveTo(815, 357, 1013, 399, 1200, 375); ctx.lineTo(1200, 500); ctx.lineTo(0, 500); ctx.fill();
      ctx.fillStyle = color3('#d3bd87', '#bcc598', '#b3b99e', wet, shade * .6); ctx.beginPath(); ctx.moveTo(0, 452); ctx.bezierCurveTo(240, 419, 369, 459, 600, 440); ctx.bezierCurveTo(847, 417, 1034, 453, 1200, 429); ctx.lineTo(1200, 500); ctx.lineTo(0, 500); ctx.fill();
      ctx.save(); ctx.globalAlpha = .17; ctx.fillStyle = '#f6dfad'; ctx.beginPath(); ctx.moveTo(1200, 365); ctx.bezierCurveTo(1000, 355, 938, 398, 813, 409); ctx.bezierCurveTo(706, 418, 683, 449, 591, 500); ctx.lineTo(843, 500); ctx.bezierCurveTo(874, 438, 968, 408, 1200, 393); ctx.closePath(); ctx.fill(); ctx.restore();
      this.acacia(145, 334, 1.04, wet, shade, time); this.acacia(510, 317, .48, wet, shade, time); this.acacia(1045, 330, .86, wet, shade, time);
      // A permanent waterhole and rain-fed puddles respond to the accumulated rain.
      const pondScale = 1 + wet * .13 + weather.water * .12;
      ctx.save(); ctx.translate(335, 432); ctx.scale(pondScale, 1 + wet * .08); ctx.fillStyle = 'rgba(226,209,156,.72)'; ctx.beginPath(); ctx.ellipse(0, 0, 128, 25, -.025, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = color3('#91aea0', '#82aa9c', '#91a99c', wet, shade * .5); ctx.beginPath(); ctx.ellipse(0, 0, 113, 17, -.025, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(242,239,203,.65)'; ctx.lineWidth = 1.3; [[-59,-2,24],[0,5,36],[52,-5,18]].forEach(([x,y,w]) => { ctx.beginPath(); ctx.moveTo(x-w/2,y); ctx.lineTo(x+w/2,y); ctx.stroke(); }); ctx.restore();
      if (weather.water > .1) {
        ctx.fillStyle = `rgba(131,169,157,${weather.water * .36})`;
        [[780,451,32],[939,383,25],[1112,458,41],[535,372,20]].forEach(([x,y,w]) => ellipse(x, y, w, 3 + weather.water * 3, ctx.fillStyle));
      }
      ctx.fillStyle = color3('#b3a575', '#96aa79', '#9ba98c', wet, shade * .55);
      ctx.beginPath(); ctx.moveTo(756, 357); ctx.quadraticCurveTo(763, 352, 768, 335); ctx.quadraticCurveTo(771, 331, 775, 340); ctx.lineTo(784, 357); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(128,119,79,.16)'; ctx.lineWidth = 1; for (const g of this.grain) { ctx.beginPath(); ctx.moveTo(g.x, g.y); ctx.lineTo(g.x + g.w, g.y); ctx.stroke(); }
      this.grassLayer(false, time, wet, shade);
      if (weather.key === 'tornado') this.tornado(weather.tornadoX, time);
      for (const animal of animals) animal.draw();
      this.grassLayer(true, time, wet, shade);
      this.foregroundPlants(time, wet, shade);
      if (weather.key === 'snow') { ctx.fillStyle = 'rgba(250,251,231,.08)'; ctx.fillRect(0, 310, W, 190); }
      particles.draw(); weather.drawBolt();
      if (weather.bolt) { ctx.fillStyle = `rgba(255,255,232,${weather.bolt.life * .42})`; ctx.fillRect(0, 0, W, H); }
      // Small, distant birds are animated independently of the wildlife.
      ctx.save(); ctx.strokeStyle = 'rgba(85,102,79,.46)'; ctx.lineWidth = 1.3; ctx.lineCap = 'round';
      for (let i = 0; i < 4; i++) { const x = 680 + i * 17 + Math.sin(time * .12) * 15, y = 106 + (i % 2) * 9; const wing = 2 + Math.sin(time * 3 + i) * 1.5; ctx.beginPath(); ctx.moveTo(x - 5, y - wing); ctx.quadraticCurveTo(x - 2, y - wing, x, y); ctx.quadraticCurveTo(x + 2, y - wing, x + 5, y - wing); ctx.stroke(); } ctx.restore();
    }
  }

  const season = new SeasonManager();
  const pool = new ParticlePool(650);
  const weather = new WeatherManager(pool);
  const scene = new Landscape();
  const elephantLeader = new Elephant(298, 359, 1.10, 2.2);
  const elephantFollower = new Elephant(190, 386, 1.18, .5); elephantFollower.leader = elephantLeader; elephantFollower.gap = 105;
  const lionLeader = new Lion(690, 398, 1.02, false, 1.9);
  const lionFollower = new Lion(595, 419, 1.08, true, .2); lionFollower.leader = lionLeader; lionFollower.gap = 90;
  const animals = [elephantLeader, new Leopard(915, 367, .96, 1), elephantFollower, lionLeader, lionFollower, new Leopard(1053, 421, 1.02, 2.8)];
  const buttons = [...document.querySelectorAll('.weather-button')];
  let displaySecond = -1;
  function syncWeather() {
    for (const button of buttons) {
      const active = button.dataset.weather === weather.key;
      button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active));
      button.disabled = button.dataset.weather === 'snow' && season.current === 'wet';
    }
    $('sceneWeather').textContent = WEATHER[weather.key].label.toUpperCase();
  }
  function setWeather(key) { if (key === 'snow' && season.current === 'wet') return; weather.set(key); syncWeather(); }
  function syncSeason() {
    const wet = season.current === 'wet';
    $('seasonName').innerHTML = `<span class="season-long">${wet ? 'Wet' : 'Dry'} season</span><span class="season-short">${wet ? 'Wet' : 'Dry'}</span>`;
    $('seasonButton').setAttribute('aria-label', `Switch season; current season is ${season.current}`);
    $('sceneSeason').textContent = `${season.current.toUpperCase()} SEASON`;
    document.querySelector('.season-symbol').textContent = wet ? '✳' : '✺';
    if (wet && weather.key === 'snow') weather.set('rain');
    syncWeather(); displaySecond = -1;
  }
  season.onChange = syncSeason;
  buttons.forEach(button => button.addEventListener('click', () => setWeather(button.dataset.weather)));
  $('seasonButton').addEventListener('click', () => season.toggle());
  document.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
    if (/^[1-6]$/.test(event.key)) setWeather(['sunny', 'rain', 'heavy', 'snow', 'thunder', 'tornado'][Number(event.key) - 1]);
    else if (event.key.toLowerCase() === 's') season.toggle();
    else if (event.key.toLowerCase() === 'd') $('debug').hidden = !$('debug').hidden;
  });
  syncSeason();

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(rect.width * ratio)); const height = Math.max(1, Math.round(rect.height * ratio));
    aspectFix = (height / H) / (width / W);
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  }
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(canvas);
  else window.addEventListener('resize', resize);
  resize();
  let lastTime = 0, sceneTime = 0, fps = 60, debugTimer = 0;
  function frame(now) {
    const realDt = lastTime ? Math.max(0, (now - lastTime) / 1000) : 0; lastTime = now;
    const dt = Math.min(realDt, .05); sceneTime += dt;
    season.update(realDt, dt);
    for (const animal of animals) animal.update(dt, season, weather);
    weather.update(dt, animals);
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    scene.draw(sceneTime, season, weather, animals, pool);
    const remaining = Math.max(0, Math.ceil(CYCLE - season.elapsed));
    if (remaining !== displaySecond) {
      displaySecond = remaining; $('seasonTimer').textContent = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
      $('seasonProgress').style.width = `${season.elapsed / CYCLE * 100}%`;
    }
    if (dt > 0) fps += (1 / dt - fps) * .05;
    debugTimer += dt;
    if (!$('debug').hidden && debugTimer > .3) { $('debug').textContent = `${Math.round(fps)} FPS · ${pool.active.length}/650 particles`; debugTimer = 0; }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
