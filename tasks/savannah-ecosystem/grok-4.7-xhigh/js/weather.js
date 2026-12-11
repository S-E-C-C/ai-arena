/* Weather particles, puddles, lightning safe-zones, and the chasing tornado. */
(function (S) {
  'use strict';

  var BOLT_SLOTS = 3;
  var MAX_JITTER = 12;
  /* Animals keep walking while a bolt is on screen, so the reserved column
     is wider than the ink by roughly a fast leopard's travel during the flash. */
  var TRAVEL_PAD = 36;

  function Puddle() {
    this.alive = false;
    this.x = 0;
    this.rx = 8;
    this.a = 0;
    this.maxA = 0.35;
  }

  function Bolt() {
    this.active = false;
    this.life = 0;
    this.max = 0.16;
    this.n = 0;
    this.pts = new Float32Array(48);
    this.impactX = 0;
  }

  function Interval() {
    this.l = 0;
    this.r = 0;
  }

  function Weather(pool) {
    this.pool = pool;
    this.id = 'sunny';
    this.acc = 0;
    this.wetness = 0;
    this.snowCover = 0;
    this.flash = 0;
    this.boltTimer = 1.4;
    this.puddles = [];
    for (var i = 0; i < 12; i++) this.puddles.push(new Puddle());
    this.bolts = [];
    for (var b = 0; b < BOLT_SLOTS; b++) this.bolts.push(new Bolt());
    this.forbid = [];
    this.merged = [];
    this.safe = [];
    for (var k = 0; k < 12; k++) {
      this.forbid.push(new Interval());
      this.merged.push(new Interval());
      this.safe.push(new Interval());
    }
    this.forbidN = 0;
    this.tornado = { live: false, fade: 0, x: -9999, y: 0, spin: 0, vx: 0 };
    this.strikeLog = new Array(12);
    this.strikeI = 0;
    this.strikeN = 0;
    this.skipped = 0;
    this.wind = 10;
  }

  Weather.prototype.set = function (id) {
    if (id === this.id) return;
    if (id !== 'sunny' && id !== 'rain' && id !== 'heavy' && id !== 'snow' && id !== 'thunder' && id !== 'tornado') return;
    /* Recycle the previous weather's particles before the new emitter starts. */
    this.pool.releaseType('rain');
    this.pool.releaseType('splash');
    this.pool.releaseType('snow');
    this.pool.releaseType('debris');
    this.pool.releaseType('dust');
    this.acc = 0;
    this.id = id;
    if (id === 'tornado') {
      this.tornado.live = true;
      this.tornado.fade = Math.max(this.tornado.fade, 0.2);
    } else if (this.tornado.live) {
      this.tornado.live = false;
    }
    for (var i = 0; i < this.bolts.length; i++) this.bolts[i].active = false;
  };

  Weather.prototype.windFor = function (id, s) {
    if (id === 'tornado') return 70 * s;
    if (id === 'heavy') return 36 * s;
    if (id === 'rain') return 20 * s;
    if (id === 'thunder') return 26 * s;
    if (id === 'snow') return 8 * s;
    return 6 * s;
  };

  function spawn(pool, type, x, y, vx, vy, life, size, r, g, b, a) {
    var p = pool.acquire();
    if (!p) return null;
    pool.tag(p, type);
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.life = life;
    p.max = life;
    p.size = size;
    p.len = 8 + Math.random() * 10;
    p.r = r;
    p.g = g;
    p.b = b;
    p.a = a;
    p.ang = Math.random() * 6.283;
    p.spin = 1 + Math.random() * 3;
    p.orbit = 0;
    p.lift = 0;
    p.phase = Math.random() * 6.28;
    return p;
  }

  Weather.prototype.emit = function (dt, env) {
    var id = this.id;
    var pool = this.pool;
    var w = env.w;
    var s = env.s;
    var wetSnow = env.seasonBlend > 0.55;
    var rate = 0;
    if (id === 'rain') rate = (env.seasonBlend > 0.5 ? 280 : 180) * Math.min(1.2, w / 800);
    else if (id === 'heavy') rate = 460 * Math.min(1.3, w / 700);
    else if (id === 'thunder') rate = 140 * Math.min(1.2, w / 800);
    else if (id === 'snow') rate = (wetSnow ? 26 : 70) * Math.min(1.2, w / 800);
    else if (id === 'sunny') rate = 10;

    this.acc += rate * dt;
    if (this.acc > 48) this.acc = 48;
    var guard = 0;
    while (this.acc >= 1 && guard < 24) {
      this.acc -= 1;
      guard++;
      if (id === 'sunny') {
        if (pool.counts.dust >= 28) { this.acc = 0; break; }
        spawn(pool, 'dust', Math.random() * w, env.groundY - 20 - Math.random() * env.h * 0.4,
          8 + Math.random() * 16, -6 - Math.random() * 10, 4 + Math.random() * 3,
          1 + Math.random() * 1.6, 230, 200, 140, 0.45);
      } else if (id === 'snow') {
        spawn(pool, 'snow', Math.random() * (w + 40) - 20, -8 - Math.random() * 30,
          this.wind * 0.25 + (Math.random() - 0.5) * 12,
          28 + Math.random() * 22,
          4 + Math.random() * 2,
          (wetSnow ? 1 : 1.4) + Math.random() * 1.8,
          255, 255, 255, wetSnow ? 0.65 : 0.9);
      } else {
        var heavy = id === 'heavy';
        spawn(pool, 'rain', Math.random() * (w + 80) - 40, -10 - Math.random() * 40,
          this.wind * (0.35 + Math.random() * 0.3),
          (heavy ? 620 : 460) + Math.random() * 180,
          0.9,
          heavy ? 1.5 : 1.15,
          heavy ? 170 : 190, heavy ? 188 : 206, heavy ? 200 : 220, heavy ? 0.45 : 0.55);
      }
    }

    if (id === 'tornado' && this.tornado.live) {
      var target = Math.min(150, 80 + (w / 16) | 0);
      var need = target - pool.counts.debris;
      if (need > 6) need = 6;
      for (var n = 0; n < need; n++) {
        var p = spawn(pool, 'debris', this.tornado.x, this.tornado.y,
          0, 0, 2.8 + Math.random() * 2.2, 1.5 + Math.random() * 2.6,
          120 + (Math.random() * 60) | 0, 90 + (Math.random() * 40) | 0, 50, 0.85);
        if (!p) break;
        p.orbit = (8 + Math.random() * 36) * s;
        p.lift = Math.random() * 20;
        p.ang = Math.random() * 6.28;
        p.spin = 3 + Math.random() * 4;
      }
    }
  };

  Weather.prototype.updateParticles = function (dt, env) {
    var items = this.pool.items;
    var ground = env.groundY;
    var tornado = this.tornado;
    var h = tornado.live ? 118 * env.s : 100 * env.s;
    for (var i = 0; i < items.length; i++) {
      var p = items[i];
      if (!p.alive) continue;
      p.life -= dt;
      if (p.life <= 0) {
        this.pool.release(p);
        continue;
      }
      if (p.type === 'debris' && tornado.fade > 0) {
        p.ang += dt * p.spin;
        p.lift += dt * (22 + p.spin * 4);
        if (p.lift > h) p.lift = Math.random() * h * 0.3;
        var taper = 0.3 + 0.7 * (1 - p.lift / h);
        p.x = tornado.x + Math.cos(p.ang) * p.orbit * taper;
        p.y = tornado.y - p.lift + Math.sin(p.ang) * 3;
        continue;
      }
      if (p.type === 'snow') {
        p.phase += dt;
        p.x += (p.vx + Math.sin(p.phase + p.ang) * 14) * dt;
        p.y += p.vy * dt;
        if (p.y > ground) this.pool.release(p);
        continue;
      }
      if (p.type === 'splash') {
        p.vy += 520 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.y > ground + 8 || p.life <= 0) this.pool.release(p);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.type === 'rain' && p.y >= ground) {
        if (Math.random() < 0.28) {
          this.pool.tag(p, 'splash');
          p.vy = -50 - Math.random() * 90;
          p.vx = (Math.random() - 0.5) * 80;
          p.life = 0.28;
          p.max = 0.28;
          p.y = ground;
          p.size = 1 + Math.random() * 1.4;
          this.tryPuddle(p.x, env);
        } else {
          this.pool.release(p);
          if (Math.random() < 0.04) this.tryPuddle(p.x, env);
        }
        continue;
      }
      if (p.y > env.h + 30 || p.x < -80 || p.x > env.w + 120) this.pool.release(p);
    }
  };

  Weather.prototype.tryPuddle = function (x, env) {
    if (this.id !== 'rain' && this.id !== 'heavy' && this.id !== 'thunder') return;
    if (Math.random() > 0.35) return;
    for (var i = 0; i < this.puddles.length; i++) {
      var d = this.puddles[i];
      if (d.alive) continue;
      d.alive = true;
      d.x = x;
      d.rx = (6 + Math.random() * 16) * env.s;
      d.a = 0.05;
      d.maxA = this.id === 'heavy' ? 0.5 : 0.32;
      return;
    }
  };

  Weather.prototype.updatePuddles = function (dt, env) {
    var raining = this.id === 'rain' || this.id === 'heavy' || this.id === 'thunder';
    for (var i = 0; i < this.puddles.length; i++) {
      var d = this.puddles[i];
      if (!d.alive) continue;
      if (raining) d.a += (d.maxA - d.a) * Math.min(1, dt * 0.8);
      else d.a -= dt * 0.15;
      if (d.a <= 0.01 && !raining) {
        d.alive = false;
        d.a = 0;
      }
    }
    var wetTarget = raining ? (this.id === 'heavy' ? 1 : 0.65) : 0;
    this.wetness += (wetTarget - this.wetness) * Math.min(1, dt * 0.4);
    var snowTarget = this.id === 'snow' ? (env.seasonBlend > 0.55 ? 0.22 : 0.55) : 0;
    this.snowCover += (snowTarget - this.snowCover) * Math.min(1, dt * 0.25);
  };

  /**
   * Lightning safe-zone
   * --------------------
   * A bolt is a vertical column. Its jagged body stays within ±MAX_JITTER
   * of the impact x (enforced when the polyline is built). An animal is hit
   * only if that column overlaps its live horizontal bounds.
   *
   * 1. Read every animal's bounds from this frame (already refreshed).
   * 2. Expand each by the bolt's max horizontal jitter plus a travel pad.
   *    Wildlife is not frozen during the flash, so the reserved gap has to
   *    stay clear for the short life of the bolt, not only the spawn frame.
   * 3. Sort and merge those forbidden intervals.
   * 4. The gaps inside the screen, inset from the edges, are safe spans.
   * 5. Sample the widest safe span. If none is wide enough, skip the strike.
   * 6. Build the polyline strictly inside ±MAX_JITTER of that x.
   * 7. Every later frame, if any animal has walked into the ink, the bolt
   *    is extinguished before it is drawn. A miss is preferred to a hit.
   */
  Weather.prototype.pickStrikeX = function (animals, width) {
    var pad = MAX_JITTER + TRAVEL_PAD;
    var edge = 10;
    var n = 0;
    var slots = this.forbid;
    for (var i = 0; i < animals.length; i++) {
      var b = animals[i].bounds;
      if (n >= slots.length) break;
      var iv = slots[n++];
      iv.l = b.l - pad;
      iv.r = b.r + pad;
    }
    this.forbidN = n;
    if (n > 1) {
      for (var a = 1; a < n; a++) {
        var v = slots[a];
        var j = a - 1;
        while (j >= 0 && slots[j].l > v.l) {
          slots[j + 1] = slots[j];
          j--;
        }
        slots[j + 1] = v;
      }
    }
    var mn = 0;
    if (n > 0) {
      var cl = slots[0].l;
      var cr = slots[0].r;
      for (var m = 1; m < n; m++) {
        if (slots[m].l <= cr) {
          if (slots[m].r > cr) cr = slots[m].r;
        } else {
          this.merged[mn].l = cl;
          this.merged[mn].r = cr;
          mn++;
          cl = slots[m].l;
          cr = slots[m].r;
        }
      }
      this.merged[mn].l = cl;
      this.merged[mn].r = cr;
      mn++;
    }
    var sn = 0;
    var cursor = edge;
    var minW = 8;
    for (var q = 0; q < mn; q++) {
      var f = this.merged[q];
      if (f.l > cursor + minW) {
        this.safe[sn].l = cursor;
        this.safe[sn].r = f.l;
        sn++;
      }
      if (f.r > cursor) cursor = f.r;
    }
    if (width - edge > cursor + minW) {
      this.safe[sn].l = cursor;
      this.safe[sn].r = width - edge;
      sn++;
    }
    if (sn === 0) return null;
    var best = 0;
    var bestW = -1;
    for (var s = 0; s < sn; s++) {
      var w = this.safe[s].r - this.safe[s].l;
      if (w > bestW) {
        bestW = w;
        best = s;
      }
    }
    var span = this.safe[best];
    var inset = Math.min(4, bestW * 0.25);
    var x = span.l + inset + Math.random() * Math.max(1, span.r - span.l - inset * 2);
    if (this.columnHits(animals, x, pad)) return null;
    return x;
  };

  Weather.prototype.columnHits = function (animals, x, pad) {
    for (var i = 0; i < animals.length; i++) {
      var b = animals[i].bounds;
      if (x >= b.l - pad && x <= b.r + pad) return true;
    }
    return false;
  };

  Weather.prototype.buildBolt = function (bolt, x, topY, groundY) {
    var pts = bolt.pts;
    var segs = 7;
    var n = 0;
    var y = topY;
    var dy = (groundY - topY) / segs;
    pts[n++] = x + (Math.random() - 0.5) * 4;
    pts[n++] = topY;
    for (var i = 1; i <= segs; i++) {
      var jx = i === segs ? x : x + (Math.random() * 2 - 1) * MAX_JITTER;
      if (jx > x + MAX_JITTER) jx = x + MAX_JITTER;
      if (jx < x - MAX_JITTER) jx = x - MAX_JITTER;
      y = topY + dy * i;
      pts[n++] = jx;
      pts[n++] = y;
    }
    pts[n - 2] = x;
    pts[n - 1] = groundY;
    bolt.n = n;
    bolt.impactX = x;
    bolt.life = 0.09;
    bolt.max = 0.09;
    bolt.active = true;
    return true;
  };

  /* True when the ink's x-interval overlaps an animal. Segments stay inside
     the vertex x-range, so an interval test covers the whole polyline. */
  Weather.prototype.boltHitsAnimal = function (bolt, animals) {
    var pts = bolt.pts;
    var minX = Infinity;
    var maxX = -Infinity;
    for (var i = 0; i < bolt.n; i += 2) {
      var x = pts[i];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
    minX -= 3;
    maxX += 3;
    for (var a = 0; a < animals.length; a++) {
      var b = animals[a].bounds;
      if (maxX >= b.l && minX <= b.r) return true;
    }
    return false;
  };

  Weather.prototype.cullUnsafeBolts = function (animals) {
    if (!animals) return;
    for (var i = 0; i < this.bolts.length; i++) {
      var b = this.bolts[i];
      if (b.active && this.boltHitsAnimal(b, animals)) {
        b.active = false;
        this.skipped++;
      }
    }
  };

  Weather.prototype.tryLightning = function (dt, env) {
    for (var i = 0; i < this.bolts.length; i++) {
      var b = this.bolts[i];
      if (!b.active) continue;
      b.life -= dt;
      if (b.life <= 0) b.active = false;
    }
    if (this.id !== 'thunder') return;
    this.boltTimer -= dt;
    if (this.boltTimer > 0) return;
    var hurry = env.seasonBlend > 0.5 ? 0.7 : 1.15;
    this.boltTimer = (0.85 + Math.random() * 1.5) * hurry;
    var slot = null;
    for (var s = 0; s < this.bolts.length; s++) {
      if (!this.bolts[s].active) { slot = this.bolts[s]; break; }
    }
    if (!slot) return;
    var x = this.pickStrikeX(env.animals, env.w);
    if (x == null) {
      this.skipped++;
      return;
    }
    var top = env.h * 0.05 + Math.random() * 16;
    this.buildBolt(slot, x, top, env.groundY - 2);
    if (this.boltHitsAnimal(slot, env.animals)) {
      slot.active = false;
      this.skipped++;
      return;
    }
    this.flash = 0.72;
    var rec = this.strikeLog[this.strikeI] || (this.strikeLog[this.strikeI] = { x: 0, time: 0 });
    rec.x = x;
    rec.time = env.time;
    this.strikeI = (this.strikeI + 1) % this.strikeLog.length;
    if (this.strikeN < this.strikeLog.length) this.strikeN++;
  };

  /**
   * Tornado chase
   * -------------
   * Each frame, pick the on-screen animal closest to the funnel and step
   * toward its x. Speed is capped below the quarry's current speed
   * (with a small floor so a resting animal is still approached).
   * The funnel therefore closes slowly and never outruns the wildlife.
   * Off-screen animals waiting to re-enter are ignored so the funnel
   * is not dragged out of view. Animal positions are not modified here.
   */
  Weather.prototype.updateTornado = function (dt, env) {
    var t = this.tornado;
    var targetFade = t.live ? 1 : 0;
    t.fade += (targetFade - t.fade) * Math.min(1, dt * 2.5);
    t.spin += dt * 6.5;
    if (!t.live && t.fade < 0.02) return;
    if (t.x < -4000) t.x = env.w * 0.18;
    t.y += (env.groundY - t.y) * Math.min(1, dt * 3);
    if (!t.live) {
      t.vx = 0;
      return;
    }
    var animals = env.animals;
    var best = null;
    var bestD = Infinity;
    for (var i = 0; i < animals.length; i++) {
      var a = animals[i];
      if (a.x < -60 || a.x > env.w + 60) continue;
      var dx = a.x - t.x;
      var dy = a.footY - t.y;
      var d = dx * dx + dy * dy * 0.15;
      if (d < bestD) {
        bestD = d;
        best = a;
      }
    }
    if (!best) {
      t.vx = 10 * env.s;
      t.x += t.vx * dt;
      return;
    }
    var dx = best.x - t.x;
    var dist = Math.abs(dx);
    var quarry = Math.abs(best.vx);
    var cap = 15 * env.s;
    var floor = 7 * env.s;
    var speed = Math.min(cap, Math.max(floor, quarry * 0.42));
    if (dist < 6) speed = Math.min(speed, dist / Math.max(dt, 0.016));
    var dir = dist < 0.8 ? 0 : (dx > 0 ? 1 : -1);
    t.vx = dir * speed;
    t.x += t.vx * dt;
    if (t.x < -20) t.x = -20;
    if (t.x > env.w + 20) t.x = env.w + 20;
  };

  Weather.prototype.update = function (dt, env) {
    this.cullUnsafeBolts(env.animals);
    this.wind = this.windFor(this.id, env.s);
    env.wind = this.wind;
    this.updateTornado(dt, env);
    env.tornadoLive = this.tornado.live;
    env.tornadoX = this.tornado.x;
    env.tornadoY = this.tornado.y;
    this.emit(dt, env);
    this.updateParticles(dt, env);
    this.updatePuddles(dt, env);
    this.tryLightning(dt, env);
    if (this.flash > 0) {
      this.flash -= dt * 2.8;
      if (this.flash < 0) this.flash = 0;
    }
    env.wetness = this.wetness;
    env.snowCover = this.snowCover;
    env.flash = this.flash;
  };

  Weather.prototype.drawPuddles = function (ctx, env) {
    if (this.wetness > 0.03) {
      ctx.fillStyle = 'rgba(40,60,70,' + (this.wetness * 0.18) + ')';
      ctx.fillRect(0, env.groundY - 2, env.w, 14 * env.s);
    }
    var y = env.groundY + 1;
    for (var i = 0; i < this.puddles.length; i++) {
      var d = this.puddles[i];
      if (!d.alive || d.a <= 0.02) continue;
      ctx.fillStyle = 'rgba(170,198,206,' + d.a + ')';
      ctx.beginPath();
      ctx.ellipse(d.x, y, d.rx, d.rx * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  Weather.prototype.drawTornado = function (ctx, env) {
    var t = this.tornado;
    if (t.fade <= 0.02) return;
    var h = 120 * env.s;
    var x = t.x;
    var y = t.y;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, t.fade));
    ctx.fillStyle = 'rgba(90,70,40,0.25)';
    ctx.beginPath();
    ctx.ellipse(x, y + 2, 34 * env.s, 7 * env.s, 0, 0, Math.PI * 2);
    ctx.fill();
    for (var i = 0; i < 16; i++) {
      var k = i / 16;
      var yy = y - k * h;
      var wob = Math.sin(t.spin * 1.3 + k * 7) * (8 + 16 * k) * env.s;
      var radX = (10 + (1 - k) * 32) * env.s;
      var radY = (3.5 + k * 3) * env.s;
      ctx.beginPath();
      ctx.ellipse(x + wob, yy, radX, radY, Math.sin(t.spin + i) * 0.4, 0, Math.PI * 2);
      var alpha = 0.08 + k * 0.28;
      ctx.fillStyle = 'rgba(92,78,58,' + alpha + ')';
      ctx.fill();
      ctx.strokeStyle = 'rgba(60,48,32,' + (alpha + 0.1) + ')';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
  };

  Weather.prototype.drawParticles = function (ctx, env) {
    var items = this.pool.items;
    ctx.lineWidth = this.id === 'heavy' ? 1.6 : 1.15;
    ctx.strokeStyle = this.id === 'heavy' ? 'rgba(180,196,208,0.55)' : 'rgba(206,220,230,0.62)';
    ctx.beginPath();
    var rain = false;
    for (var i = 0; i < items.length; i++) {
      var p = items[i];
      if (!p.alive || p.type !== 'rain') continue;
      rain = true;
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 0.014, p.y - Math.max(7, p.len));
    }
    if (rain) ctx.stroke();

    for (var j = 0; j < items.length; j++) {
      var q = items[j];
      if (!q.alive) continue;
      if (q.type === 'snow') {
        ctx.globalAlpha = q.a * Math.min(1, q.life / 0.4);
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(q.x, q.y, q.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (q.type === 'splash') {
        var k = 1 - q.life / q.max;
        ctx.globalAlpha = 0.7 * (1 - k);
        ctx.strokeStyle = 'rgba(220,235,240,0.9)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(q.x, env.groundY, (2 + k * 7) * q.size, (0.8 + k * 2) * q.size, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (q.type === 'debris') {
        ctx.globalAlpha = Math.min(1, q.life) * q.a * this.tornado.fade;
        ctx.fillStyle = 'rgb(' + (q.r | 0) + ',' + (q.g | 0) + ',' + (q.b | 0) + ')';
        ctx.save();
        ctx.translate(q.x, q.y);
        ctx.rotate(q.ang);
        ctx.fillRect(-q.size, -q.size * 0.4, q.size * 2, q.size * 0.8);
        ctx.restore();
      } else if (q.type === 'dust') {
        ctx.globalAlpha = 0.35 * Math.min(1, q.life);
        ctx.fillStyle = 'rgb(' + q.r + ',' + q.g + ',' + q.b + ')';
        ctx.fillRect(q.x, q.y, q.size, q.size);
      }
    }
    ctx.globalAlpha = 1;
  };

  Weather.prototype.drawLightning = function (ctx, env) {
    if (this.flash > 0.02) {
      ctx.fillStyle = 'rgba(235,240,255,' + (this.flash * 0.45) + ')';
      ctx.fillRect(0, 0, env.w, env.h);
    }
    for (var i = 0; i < this.bolts.length; i++) {
      var b = this.bolts[i];
      if (!b.active) continue;
      var alpha = Math.max(0, b.life / b.max);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(180,200,255,0.45)';
      ctx.lineWidth = 7;
      strokeBolt(ctx, b);
      ctx.strokeStyle = 'rgba(245,250,255,0.95)';
      ctx.lineWidth = 2;
      strokeBolt(ctx, b);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.beginPath();
      ctx.ellipse(b.impactX, env.groundY, 10, 3.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  };

  function strokeBolt(ctx, bolt) {
    var pts = bolt.pts;
    ctx.beginPath();
    ctx.moveTo(pts[0], pts[1]);
    for (var i = 2; i < bolt.n; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    ctx.stroke();
  }

  S.Weather = Weather;
  S.MAX_JITTER = MAX_JITTER;
})(window.Savanna = window.Savanna || {});
