/* animals.js — 動物：共用步態/IK、群體行為、獅子 / 大象 / 豹的狀態機與繪製
 *
 *   Animal ─┬─ Elephant
 *           └─ Feline ─┬─ Lion
 *                      └─ Leopard
 *   Herd：管理一群動物的隊形、步調與集體狀態（休息、巡邏）
 *   Climate：把「天氣權重 × 季節」混合成一組連續的行為參數
 */
'use strict';

/* 各天氣對行為的影響。speed 為速度倍率；spread 隊形鬆緊；rest 休息意願；act 特殊動作頻率；fear 恐懼 */
const WEATHER_BEHAVIOR = {
  sunny:   { lion: 1,    elephant: 1,    leopard: 1,    spread: 1,    rest: 1,    act: 1,    fear: 0 },
  rain:    { lion: 0.9,  elephant: 1.12, leopard: 0.95, spread: 0.88, rest: 0.5,  act: 1.4,  fear: 0 },
  heavy:   { lion: 0.76, elephant: 0.86, leopard: 0.82, spread: 0.68, rest: 0.25, act: 1.1,  fear: 0.12 },
  snow:    { lion: 0.64, elephant: 0.7,  leopard: 0.74, spread: 0.56, rest: 0.45, act: 0.5,  fear: 0 },
  thunder: { lion: 1.55, elephant: 1.45, leopard: 1.6,  spread: 0.74, rest: 0,    act: 0.4,  fear: 0.62 },
  tornado: { lion: 1.9,  elephant: 1.75, leopard: 1.95, spread: 0.86, rest: 0,    act: 0,    fear: 1 },
};

class Climate {
  constructor() { for (const k in WEATHER_BEHAVIOR.sunny) this[k] = WEATHER_BEHAVIOR.sunny[k]; }
  update(weights, season) {
    for (const k in WEATHER_BEHAVIOR.sunny) {
      let v = 0;
      for (const id of WEATHER_IDS) v += WEATHER_BEHAVIOR[id][k] * weights[id];
      this[k] = v;
    }
    this.lion *= season.speed; this.elephant *= season.speed; this.leopard *= season.speed;
    this.spread *= season.spread; this.rest *= season.rest; this.act *= season.action;
  }
}

const EDGE = 330;              // 畫面外的循環緩衝；大於最大動物身長 + 鏡頭位移
let _animalId = 0;

/* ---------------------------------------------------------------------- */
class Animal {
  constructor(world, opts) {
    this.world = world;
    this.id = _animalId++;
    this.size = opts.size || 1;
    this.depth = this.lane = this.homeLane = opts.depth;
    this.x = opts.x;
    this.lift = 0;             // 離地高度（爬樹、跳躍）
    this.angle = 0;
    this.speed = 0;
    this.pace = 1;             // 由 Herd 調整的步調倍率
    this.phase = Math.random();
    this.clock = Math.random() * 20;
    this.state = 'walk'; this.stateT = 0; this.stateLen = 0;
    this.mood = 'calm'; this.moodT = 0; this.moodCool = rand(1, 7);
    this.selected = 0;
    this.blinkT = rand(1, 5);
    this._steps = [0, 0, 0, 0];
  }

  get groundY() { return this.world.view.groundY(this.depth); }
  get scale() { return this.world.view.depthScale(this.depth) * this.size; }
  get back() { return this.extentBack * this.scale; }
  get front() { return this.extentFront * this.scale; }
  get sortY() { return this.groundY; }
  /** 身體最高點（含抬起的象鼻、直立攀爬時的身長），以本地單位計。 */
  get reachUp() { return this.extentFront > 150 ? 285 : 130; }
  get onScreen() { return this.x > 40 && this.x < this.world.view.w - 40; }

  setState(s, len = 0) { this.state = s; this.stateT = 0; this.stateLen = len; }
  feel(mood, seconds = 3) { this.mood = mood; this.moodT = seconds; this.moodCool = seconds + rand(6, 14); }

  update(dt) {
    this.clock += dt; this.stateT += dt;
    this.moodT = Math.max(0, this.moodT - dt);
    this.selected = Math.max(0, this.selected - dt);
    if ((this.moodCool -= dt) <= 0) this.feel(this.currentMood());
    if ((this.blinkT -= dt) < -0.14) this.blinkT = rand(2, 6);

    // 龍捲風的風壓：越靠近跑得越快
    const tornado = this.world.weather.tornado;
    this.gale = approach(this.gale || 0, tornado.influence(this.x), 3, dt);
    const want = this.think(dt) * (1 + this.gale * 0.35);
    this.speed = approach(this.speed, want, want > this.speed ? 1.7 : 2.4, dt);
    this.depth = approach(this.depth, this.lane, 0.7, dt);
    this.x += this.speed * dt;

    // 步頻由實際位移推算，腳掌著地期間相對地面靜止，不會滑步
    this.stride = this.strideAt(this.speed / this.scale);
    this.phase += (this.speed * dt) / (this.stride * this.scale);
    this._footfalls();

    // 無縫循環：只平移一個週期，速度、步態、狀態全部保留
    const span = this.world.view.w + EDGE * 2;
    if (this.x > this.world.view.w + EDGE) { this.x -= span; this.onLoop(); }
  }

  onLoop() {}
  currentMood() {
    const { climate, weather } = this.world;
    if (climate.fear > 0.4) return 'scared';
    if (weather.current === 'snow') return 'cold';
    return 'calm';
  }

  _footfalls() {
    const w = this.world;
    if (this.lift > 2 || this.x < -100 || this.x > w.view.w + 100) return;
    for (let i = 0; i < 4; i++) {
      const n = Math.floor(this.phase + this.legOffset(i));
      if (n === this._steps[i]) continue;
      this._steps[i] = n;
      const heavy = this.extentFront > 150, dry = 1 - Math.max(w.season.wet * 0.7, w.scenery.puddle, w.scenery.snow);
      const fx = this.x + (i % 2 ? this.shX : this.hipX) * this.scale + 14, fy = this.groundY;
      if (w.scenery.waterAt(fx, fy)) { w.particles.splash(fx, fy); w.particles.ripple(fx, fy, 14 * this.scale + 6); }
      else if (Math.random() < dry * (heavy ? 0.7 : 0.4) + this.speed / 420) w.particles.puff(fx, fy, (heavy ? 13 : 7) * this.scale + this.speed * 0.03, -this.speed * 0.1);
    }
  }

  /** 腿序：0 近後、1 近前、2 遠後、3 遠前。run=0 為四拍慢步，run=1 為前後成對的疾馳。 */
  legOffset(i) {
    const run = this.run || 0;
    return lerp([0, 0.75, 0.5, 0.25][i], [0, 0.58, 0.1, 0.48][i], run);
  }

  /** 依步態相位回傳腳掌相對髖關節的 (x, y)，寫入 out。 */
  foot(i, out) {
    const ph = frac(this.phase + this.legOffset(i)), duty = this.duty, half = (duty * this.stride) / 2;
    const amp = Math.min(1, this.speed / (22 * this.scale));
    if (ph < duty) { out.x = half - 2 * half * (ph / duty); out.y = 0; }
    else {
      const t = (ph - duty) / (1 - duty);
      out.x = -half + 2 * half * t * t * (3 - 2 * t);
      out.y = -this.stepLift * Math.sin(Math.PI * t) * (1 + (this.run || 0));
    }
    out.x *= amp * (1 + (this.run || 0) * 0.35); // 疾馳時四肢伸得更開
    out.y *= amp;
    return out;
  }

  draw(ctx) {
    if (this.x + this.front < this.world.camera - 60 || this.x - this.back > this.world.camera + this.world.view.w + 60) return;
    const y = this.groundY, s = this.scale;
    if (this.lift < 60) this.world.scenery.shadow(ctx, this.x + 6 * s, y, (this.extentBack * 0.62 + 30) * s, 8 * s + 2);
    ctx.save();
    ctx.translate(this.x, y - this.lift);
    ctx.scale(s, s);
    if (this.angle) ctx.rotate(this.angle);
    this.render(ctx);
    ctx.restore();
  }

  /** 毛色快取：色盤版本改變才重建漸層；同種動物共用。 */
  coats(ctx) {
    const cls = this.constructor, v = this.world.palette.version;
    if (!cls._coat || cls._coatVersion !== v || cls._coatCtx !== ctx) { cls._coat = cls.mix(ctx, this.world.palette); cls._coatVersion = v; cls._coatCtx = ctx; }
    return cls._coat;
  }

  /** 背部受光邊；下雪時變成薄薄的積雪。 */
  rim(ctx, path, width) {
    const snow = this.world.scenery.snow, sun = this.world.weather.weights.sunny;
    ctx.lineCap = 'round';
    ctx.strokeStyle = snow > 0.1 ? `rgba(250,252,255,${(snow * 0.95).toFixed(2)})` : this.world.palette.alpha('sun', 0.12 + sun * 0.4);
    ctx.lineWidth = width * (1 + snow * 1.6);
    ctx.stroke(path);
    ctx.lineCap = 'butt';
  }
}

/* ======================================================================
 * 群體：領袖定步調，成員追各自的隊形位置（環狀距離，跨越循環邊界也成立）
 * ====================================================================== */
class Herd {
  constructor(world, members, gaps) {
    this.world = world; this.members = members; this.leader = members[0];
    this.gaps = gaps;          // 每位成員落後領袖的距離
    this.mode = 'walk'; this.timer = rand(9, 15); this.since = 0;
    this.canRest = members[0].species === 'lion';
    for (const m of members) m.herd = this;
  }

  update(dt) {
    const { climate, view } = this.world, span = view.w + EDGE * 2, lead = this.leader;
    this.timer -= dt; this.since += dt;
    if (this.timer <= 0 || (this.mode === 'rest' && climate.fear > 0.3)) this.nextMode();
    const halted = lead.speed < 8;
    for (let i = 1; i < this.members.length; i++) {
      const m = this.members[i];
      let d = lead.x - this.gaps[i] * climate.spread * view.zoom - m.x;
      d -= Math.round(d / span) * span;            // 取環狀最短差
      m.pace = clamp(1 + d / 130, halted ? 0 : 0.45, 1.75);
    }
  }

  nextMode() {
    const { climate, view } = this.world;
    this.since = 0;
    const visible = this.members.every((m) => m.x > view.w * 0.06 && m.x < view.w * 0.92);
    if (this.canRest && this.mode !== 'rest' && visible && Math.random() < 0.6 * climate.rest) {
      this.mode = 'rest'; this.timer = rand(6, 10);
      this.members.forEach((m) => m.feel('sleepy', 4));
    } else if (this.mode === 'walk' && Math.random() < 0.45) {
      this.mode = 'patrol'; this.timer = rand(5, 9);
      this.leader.feel('alert');
    } else {
      this.mode = 'walk'; this.timer = rand(10, 18) / Math.max(0.5, climate.act);
    }
  }
}

/* ======================================================================
 * 大象
 * ====================================================================== */
const ELEPHANT_ART = (() => {
  const body = new Path2D('M-108,-116 C-119,-160 -96,-187 -54,-187 C-20,-187 2,-172 32,-179 C58,-187 80,-190 96,-178 C116,-150 106,-104 78,-86 C40,-70 -40,-66 -72,-80 C-96,-88 -104,-98 -108,-116 Z');
  const back = new Path2D('M-106,-146 C-100,-176 -80,-185 -54,-185 C-20,-185 2,-170 32,-177 C54,-184 70,-187 84,-182');
  const head = new Path2D('M-14,-22 C-6,-46 26,-52 46,-36 C60,-24 68,-6 68,16 C66,28 50,32 42,34 C34,44 12,42 2,24 C-12,10 -20,-6 -14,-22 Z');
  const ear = new Path2D('M8,-34 C-14,-54 -52,-46 -62,-16 C-68,12 -50,44 -30,58 C-22,60 -20,48 -10,36 C4,22 12,4 12,-10 Z');
  const earFold = new Path2D('M4,-28 C-16,-44 -44,-38 -54,-14 M-2,-8 C-18,-10 -34,4 -38,26 M2,4 C-10,8 -20,22 -24,40');
  const creases = new Path2D('M-86,-150 C-92,-128 -88,-108 -78,-94 M-60,-86 C-44,-92 -30,-92 -14,-84 M30,-160 C22,-138 24,-116 34,-98 M52,-164 C46,-150 46,-134 50,-122 M-30,-168 C-34,-150 -32,-134 -26,-120');
  return { body, back, head, ear, earFold, creases };
})();

/* 象鼻姿勢：頭部座標系的 5 個控制點 */
const TRUNK = {
  rest:  [54, 4, 70, 40, 72, 82, 64, 116, 74, 136],
  mouth: [54, 4, 82, 40, 80, 76, 54, 74, 40, 42],
  raise: [54, 4, 84, 6, 106, -20, 102, -56, 120, -80],
  spray: [54, 4, 82, -8, 86, -46, 58, -76, 22, -84],
};
const TRUNK_W = [19, 14.5, 11, 8.5, 6.5];

class Elephant extends Animal {
  constructor(world, opts) {
    super(world, opts);
    this.species = 'elephant'; this.label = opts.calf ? '小象' : '大象';
    this.calf = !!opts.calf;
    this.base = 41; this.duty = 0.68; this.stepLift = 13;
    this.hipX = -72; this.shX = 58;
    this.extentBack = 128; this.extentFront = 212;
    this.trunk = TRUNK.rest.slice(); this.goal = TRUNK.rest; this._drink = TRUNK.rest.slice();
    this.headTilt = 0; this.earSpread = 0;
    this.thirsty = true; this.trunkCool = rand(3, 9);
  }
  strideAt(v) { return 118 + v * 0.35; }
  onLoop() { this.thirsty = Math.random() < lerp(0.95, 0.6, this.world.season.wet); }

  think(dt) {
    const { climate, scenery, weather, particles } = this.world, pool = scenery.pool, s = this.scale;
    const calm = climate.fear < 0.3;
    const reach = this.x + (this.calf ? 172 : 176) * s; // 鼻尖可及之處
    let speed = this.base * climate.elephant * this.pace * (this.world.view.zoom);
    if (this.state !== 'drink') this.lane = this.homeLane;

    if (this.state === 'walk') {
      this.goal = TRUNK.rest;
      const near = reach > pool.x - pool.rx * 1.5 && reach < pool.x + pool.rx * 0.5;
      if (this.thirsty && calm && near) this.lane = 0.36; // 靠向水邊
      if (this.thirsty && calm && reach > pool.x - pool.rx * (this.calf ? 0.7 : 0.62) && reach < pool.x + pool.rx * 0.5) {
        this.setState('drink', rand(6, 9)); this.thirsty = false; this.feel('thirsty');
      } else if ((this.trunkCool -= dt * (climate.act + climate.fear)) <= 0 && this.onScreen) {
        this.setState('trunkUp', rand(2.2, 3.4)); this.trunkCool = rand(7, 14);
        this.feel(calm ? 'happy' : 'scared');
      }
    } else if (this.state === 'trunkUp') {
      this.goal = TRUNK.raise; speed *= 0.8;
      if (this.stateT > this.stateLen) this.setState('walk');
    } else if (this.state === 'drink') {
      speed = 0;
      // 吸水 → 捲入口中 → 再吸水；最後一次往背上噴水降溫
      const t = this.stateT, left = this.stateLen - t;
      if (left < 1.5 && !this.calf) {
        this.goal = TRUNK.spray;
        if (left < 1.05 && left > 0.2) for (let i = 0; i < 2; i++) this._spray(particles);
      } else this.goal = t % 3 < 1.9 ? this._drinkPose(pool) : TRUNK.mouth;
      if (this.goal === this._drink && t % 3 > 0.8 && Math.random() < dt * 5) particles.ripple(this.x + 176 * s, this.groundY + this._dip * s, 16);
      if (t > this.stateLen || !calm) { this.setState('walk'); this.trunkCool = rand(5, 9); this.feel(calm ? 'happy' : 'scared'); }
    }
    const k = 1 - Math.exp(-(this.state === 'drink' ? 4 : 3) * dt);
    for (let i = 0; i < 10; i++) this.trunk[i] += (this.goal[i] - this.trunk[i]) * k;
    this.headTilt = approach(this.headTilt, this.goal === this._drink ? 0.26 : this.goal === TRUNK.raise ? -0.16 : 0, 3, dt);
    this.earSpread = approach(this.earSpread, climate.fear + (weather.current === 'sunny' ? 0.15 : 0), 2, dt);
    return speed;
  }

  _drinkPose(pool) {
    // 鼻尖對準水面：把水面高度換算成頭部座標（含頭部傾角的反旋轉）
    const k = this.calf ? 1.2 : 1; // 小象頭部放大 1.2 倍，座標需除回來
    this._dip = clamp((pool.y - pool.ry * 0.55 - this.groundY) / this.scale, 0, 60);
    const a = -this.headTilt, tx = 86 / k, ty = (158 + this._dip) / k, c = Math.cos(a), s = Math.sin(a), p = this._drink;
    const x = tx * c - ty * s, y = tx * s + ty * c;
    p[2] = lerp(54, x, 0.45) + 14; p[3] = lerp(4, y, 0.26); p[4] = lerp(54, x, 0.7) + 12; p[5] = lerp(4, y, 0.55);
    p[6] = x + 1; p[7] = y - 32; p[8] = x; p[9] = y;
    return p;
  }

  _spray(ps) {
    const s = this.scale;
    ps.spawn('spray', this.x + 108 * s, this.groundY - 250 * s, rand(-190, -40), rand(-170, -60), 1.6, rand(1.6, 3.2), this.groundY + rand(-6, 12));
  }

  static mix(ctx, p) {
    const lin = (y0, y1, stops) => { const g = ctx.createLinearGradient(0, y0, 0, y1); stops.forEach(([o, c]) => g.addColorStop(o, p.coat(hex(c)))); return g; };
    return {
      skin: lin(-190, 0, [[0, '#b9aea3'], [0.4, '#978c84'], [0.78, '#7d726b'], [1, '#8f7866']]),
      far: lin(-120, 0, [[0, '#5f5650'], [1, '#6d5d51']]),
      head: lin(-52, 60, [[0, '#bdb2a7'], [0.6, '#998e86'], [1, '#867b74']]),
      trunk: p.coat(hex('#978c84')), ear: lin(-50, 60, [[0, '#a79b92'], [1, '#7f736d']]), earIn: p.coat(hex('#6a5e59')),
      line: 'rgba(48,38,34,0.3)', dark: p.coat(hex('#3a302c')), tusk: p.coat(hex('#f7ecd2'), 0.5), tuskFar: p.coat(hex('#cdbd9f'), 0.6), nail: p.coat(hex('#d2c4b2')),
    };
  }

  _leg(ctx, i, dy, style, coat) {
    const near = i < 2, front = i % 2, hx = (front ? this.shX : this.hipX) + (near ? 0 : 20), hy = -102;
    const f = this.foot(i, _foot), fx = hx + f.x, fy = f.y - dy;
    const j = solveJoint(hx, hy, fx, fy - 12, 50, 48, 1);
    ctx.fillStyle = style;
    ctx.beginPath();
    tube(ctx, [hx, hy, j.x, j.y, fx, fy - 12], front ? [25, 18.5, 16.5] : [31, 19, 16], 6);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(fx - 17, fy - 18); ctx.lineTo(fx - 19, fy - 3); ctx.quadraticCurveTo(fx - 19, fy, fx - 15, fy);
    ctx.lineTo(fx + 17, fy); ctx.quadraticCurveTo(fx + 21, fy, fx + 20, fy - 4); ctx.lineTo(fx + 16, fy - 18); ctx.closePath(); ctx.fill();
    if (near) {
      ctx.fillStyle = coat.nail; ctx.beginPath();
      for (let k = 0; k < 3; k++) { const nx = fx + 4 + k * 6.4; ctx.moveTo(nx + 3, fy - 1); ctx.ellipse(nx, fy - 1.4, 3, 3.8, 0, Math.PI, TAU); }
      ctx.fill();
      ctx.strokeStyle = coat.line; ctx.lineWidth = 1.2; ctx.beginPath();
      ctx.moveTo(j.x - 13, j.y - 1); ctx.quadraticCurveTo(j.x, j.y + 5, j.x + 14, j.y - 2);
      ctx.moveTo(j.x - 12, j.y + 6); ctx.quadraticCurveTo(j.x, j.y + 11, j.x + 13, j.y + 5); ctx.stroke();
    }
  }

  render(ctx) {
    const c = this.coats(ctx), A = ELEPHANT_ART, t = this.clock, moving = Math.min(1, this.speed / 25);
    const bob = Math.sin(this.phase * TAU * 2) * 1.8 * moving + Math.sin(t * 1.3) * 0.6;
    ctx.translate(0, bob);
    ctx.rotate(-this.gale * 0.02);

    // 尾巴
    const sw = Math.sin(t * 1.9) * 9;
    ctx.fillStyle = c.far; ctx.beginPath();
    tube(ctx, [-104, -150, -119, -124, -121 + sw * 0.5, -96, -118 + sw, -72], [6, 3.6, 2.6, 2], 5);
    ctx.fill();
    ctx.fillStyle = c.dark; ctx.beginPath(); ctx.ellipse(-118 + sw * 1.05, -66, 3.4, 9, -sw * 0.02, 0, TAU); ctx.fill();

    this._leg(ctx, 2, bob, c.far, c); this._leg(ctx, 3, bob, c.far, c);
    ctx.fillStyle = c.skin; ctx.fill(A.body);
    this.rim(ctx, A.back, 3);
    this._leg(ctx, 0, bob, c.skin, c); this._leg(ctx, 1, bob, c.skin, c);
    ctx.strokeStyle = c.line; ctx.lineWidth = 1.6; ctx.stroke(A.creases);

    // 頭部（以頸部為軸）
    ctx.save();
    ctx.translate(90, -158); ctx.rotate(this.headTilt + Math.sin(this.phase * TAU * 2 + 1) * 0.025 * moving);
    if (this.calf) ctx.scale(1.2, 1.2);
    if (!this.calf) { ctx.fillStyle = c.tuskFar; ctx.beginPath(); tube(ctx, [48, 22, 66, 40, 88, 40, 102, 30], [4.4, 3.8, 2.6, 0.8], 5); ctx.fill(); }

    const p = this.trunk, q = _trunkPts, sway = Math.sin(this.phase * TAU + this.id) * 7 * moving + Math.sin(t * 0.9 + this.id) * 5;
    for (let i = 0; i < 5; i++) { q[i * 2] = p[i * 2] + sway * (i * i) / 16; q[i * 2 + 1] = p[i * 2 + 1]; }
    ctx.fillStyle = c.trunk; ctx.beginPath();
    const n = tube(ctx, q, TRUNK_W, 7); ctx.fill();
    ctx.strokeStyle = c.line; ctx.lineWidth = 1.1; ctx.beginPath();
    for (let i = 3; i < n - 1; i += 2) { // 象鼻皺褶直接取用 tube 的取樣點
      const w = _tw[i] * 0.86;
      ctx.moveTo(_tx[i] - _nx[i] * w, _ty[i] - _ny[i] * w);
      ctx.quadraticCurveTo(_tx[i] + _ny[i] * 3, _ty[i] - _nx[i] * 3, _tx[i] + _nx[i] * w * 0.3, _ty[i] + _ny[i] * w * 0.3);
    }
    ctx.stroke();

    ctx.fillStyle = c.head; ctx.fill(A.head);
    if (!this.calf) { ctx.fillStyle = c.tusk; ctx.beginPath(); tube(ctx, [40, 24, 56, 46, 80, 50, 98, 38], [5.4, 4.6, 3.2, 0.9], 6); ctx.fill(); }
    // 眼睛
    ctx.fillStyle = c.dark; ctx.beginPath();
    if (this.blinkT < 0) ctx.rect(33, -8, 7, 1.4); else ctx.ellipse(37, -8, 3, 2.7, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = c.line; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(30, -11); ctx.quadraticCurveTo(37, -16, 43, -9); ctx.moveTo(31, -3); ctx.quadraticCurveTo(37, 0, 42, -3); ctx.stroke();
    if (this.blinkT >= 0) { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(38, -9, 0.9, 0, TAU); ctx.fill(); }

    // 大耳朵：散熱搧動；驚嚇時張開
    const flap = Math.sin(t * (1.6 + this.earSpread * 2)) * (0.1 + this.earSpread * 0.06);
    ctx.translate(8, -8); ctx.transform(0.94 + this.earSpread * 0.16 + flap, flap * 0.35, 0, 1, 0, 0); ctx.translate(-4, 2);
    ctx.fillStyle = c.earIn; ctx.save(); ctx.translate(-3, 3); ctx.fill(A.ear); ctx.restore();
    ctx.fillStyle = c.ear; ctx.fill(A.ear);
    ctx.strokeStyle = c.line; ctx.lineWidth = 1.5; ctx.stroke(A.earFold);
    ctx.restore();
  }

  get statusText() { return { walk: '隨群漫步', trunkUp: '抬鼻嗅風', drink: '正在喝水' }[this.state]; }
  get headPoint() { return [150, -224]; }
}
const _foot = { x: 0, y: 0 };
const _trunkPts = new Array(10).fill(0);

/* ======================================================================
 * 貓科共用骨架
 * ====================================================================== */
class Feline extends Animal {
  constructor(world, opts) {
    super(world, opts);
    this.duty = 0.62; this.stepLift = 9; this.run = 0;
    this.crouch = 0; this.crouchGoal = 0;       // 0 站立、約 0.35 潛行、1 趴下
    this.headLow = 0; this.tailUp = 0; this.dangle = 0;
    this.hipX = -48; this.shX = 40;
  }
  strideAt(v) { return lerp(96, 235, clamp((v - 50) / 200, 0, 1)); }

  update(dt) {
    super.update(dt);
    const v = this.speed / this.scale;
    this.run = approach(this.run, clamp((v - 135) / 90, 0, 1), 3, dt);
    this.duty = lerp(0.62, 0.36, this.run);
    this.crouch = approach(this.crouch, this.crouchGoal, this.crouchGoal > this.crouch ? 2.2 : 3.4, dt);
  }

  _hind(ctx, i, dy, G) {
    const near = i < 2, hx = this.hipX + (near ? 0 : 9), hy = -G.hip, f = this.foot(i, _foot);
    const lie = clamp(this.crouch * 2 - 1, 0, 1), hang = near ? this.dangle : 0;
    const fx = lerp(hx + f.x - 3, hx + 32, lie) - hang * 24, fy = lerp(f.y, 0, lie) - dy + hang * 30;
    const kx = fx - lerp(9 + f.y * -0.4, 18, lie) * (1 - hang), ky = fy - lerp(19, 4, lie) - hang * 8;
    const j = solveJoint(hx, hy, kx, ky, G.thigh, G.shank, 1), w = G.hindW;
    ctx.beginPath(); tube(ctx, [hx, hy, j.x, j.y, kx, ky, fx, fy - 5], w, 6);
    ctx.moveTo(fx + 13, fy - 4); ctx.ellipse(fx + 4, fy - 4.2, 9.5, 4.4, 0, 0, TAU, true);
    ctx.fill();
    if (near) { const L = this._legSpots; L[0] = hx + 5; L[1] = hy + 12; L[2] = j.x; L[3] = j.y; L[4] = kx; L[5] = ky; }
  }

  _fore(ctx, i, dy, G) {
    const near = i < 2, hx = this.shX + (near ? 0 : 8), hy = -G.sh, f = this.foot(i, _foot);
    const lie = clamp(this.crouch * 2 - 1, 0, 1);
    const fx = lerp(hx + f.x + 2, hx + (near ? 44 : 36), lie), fy = lerp(f.y, 0, lie) - dy;
    const j = solveJoint(hx, hy, fx, fy - 5, G.upper, G.fore, -1), jy = Math.min(j.y, -dy - 5);
    ctx.beginPath(); tube(ctx, [hx, hy, j.x, jy, lerp(j.x, fx, 0.6), lerp(jy, fy - 5, 0.6), fx, fy - 5], G.foreW, 6);
    ctx.moveTo(fx + 13, fy - 4); ctx.ellipse(fx + 4, fy - 4.2, 9.5, 4.4, 0, 0, TAU, true);
    ctx.fill();
    if (near) { const L = this._legSpots; L[6] = hx; L[7] = hy + 14; L[8] = j.x + 2; L[9] = jy; L[10] = fx; L[11] = fy - 14; }
  }

  render(ctx) {
    const c = this.coats(ctx), G = this.geo, A = this.art, t = this.clock;
    const gallop = Math.sin(this.phase * TAU), moving = Math.min(1, this.speed / 25), snow = this.world.weather.weights.snow;
    const breathe = Math.sin(t * 1.8) * 0.8;
    const dy = this.crouch * G.drop + (lerp(Math.sin(this.phase * TAU * 2) * 1.6, gallop * 6 + 6, this.run)) * moving + breathe * 0.5 + (snow > 0.5 ? Math.sin(t * 46) * 0.35 : 0);
    ctx.translate(0, dy);
    ctx.rotate(Math.cos(this.phase * TAU) * 0.055 * this.run * moving - this.gale * 0.02);

    this._tail(ctx, c, t);
    ctx.fillStyle = c.far; this._hind(ctx, 2, dy, G); this._fore(ctx, 3, dy, G);

    ctx.save();
    ctx.scale(1 + gallop * 0.035 * this.run, 1);     // 疾馳時脊椎伸縮
    ctx.fillStyle = c.coat; ctx.fill(A.body);
    ctx.save(); ctx.clip(A.body);
    ctx.fillStyle = c.under; ctx.fill(A.belly);
    this.pattern(ctx, c);
    ctx.restore();
    this.rim(ctx, A.back, 2.2);
    ctx.restore();

    ctx.fillStyle = c.coat; this._hind(ctx, 0, dy, G); this._fore(ctx, 1, dy, G);
    this.legPattern(ctx, c);
    ctx.strokeStyle = c.line; ctx.lineWidth = 1.5; ctx.lineCap = 'round'; ctx.stroke(A.muscle); ctx.lineCap = 'butt';

    // 頸與頭
    const nod = Math.sin(this.phase * TAU * 2 + 0.8) * 1.8 * moving, sleepy = this.sleeping ? 1 : 0;
    this._nap = lerp(this._nap || 0, sleepy, 0.05);
    const hx = G.headX + this.headLow * 6 + this._nap * 8, hy = G.headY + nod + this.headLow * 20 + this._nap * 22;
    ctx.fillStyle = c.coat; ctx.beginPath();
    tube(ctx, [G.shX0, -G.sh - 6, lerp(G.shX0, hx, 0.55), lerp(-G.sh - 9, hy, 0.55), hx, hy + 1], G.neckW, 6); ctx.fill();
    this.mane(ctx, c, hx, hy, t);
    ctx.save(); ctx.translate(hx, hy); ctx.rotate(this.headLow * 0.1 + this._nap * 0.18 + Math.sin(t * 0.6 + this.id) * 0.04); ctx.scale(G.headS, G.headS);
    this.face(ctx, c); ctx.restore();
  }

  _tail(ctx, c, t) {
    const G = this.geo, s = Math.sin(t * 1.7 + this.id), s2 = Math.sin(t * 1.7 - 1.1 + this.id), L = G.tail, up = Math.max(this.tailUp, this.run), d = this.dangle, lie = clamp(this.crouch * 2 - 1, 0, 1) * (1 - d);
    const x0 = -60, y0 = -G.hip - 8;
    const x1 = x0 - L * 0.3, y1 = y0 + lerp(18, 2, up) + lie * 8;
    const x2 = x0 - L * lerp(lerp(0.46, 0.66, up), 0.34, d), y2 = y0 + lerp(42, -2, up) + s * 4 - lie * 8 + d * 6;
    const x3 = x0 - L * lerp(lerp(0.72, 1, up), 0.36, d) - s2 * 4, y3 = y0 + lerp(L * 0.42, -6, up) + s2 * 10 - lie * 10 + d * 34;
    ctx.fillStyle = c.tail; ctx.beginPath(); tube(ctx, [x0, y0, x1, y1, x2, y2, x3, y3], G.tailW, 6); ctx.fill();
    this.tailTip(ctx, c, x2, y2, x3, y3);
  }

  pattern() {} legPattern() {} mane() {} tailTip() {}

  static catCoat(ctx, p, k) {
    const g = ctx.createLinearGradient(0, -94, 0, 4);
    [[0, k.top], [0.42, k.mid], [1, k.low]].forEach(([o, c]) => g.addColorStop(o, p.coat(hex(c))));
    const out = { coat: g, line: 'rgba(60,30,12,0.3)' };
    for (const key in k.flat) out[key] = p.coat(hex(k.flat[key]));
    return out;
  }
}

const FACE = {
  skull: new Path2D('M-13,-8 C-11,-17 0,-20 8,-15 C13,-12 17,-8 24,-5 C29,-3 29,3 26,6 C23,11 15,14 7,13 C-4,14 -14,8 -13,-8 Z'),
  muzzle: new Path2D('M15,-1 C20,-3 28,-1 27,4 C25,10 16,13 9,12 C6,8 10,1 15,-1 Z'),
  nose: new Path2D('M21,-6 C25,-6 29,-3 28,-1 C27,2 24,2 22,0 Z'),
  mouth: new Path2D('M25,3 C23,7 18,8 14,7'),
  ear: new Path2D('M-10,-13 C-12,-23 -3,-26 1,-17 C0,-13 -6,-10 -10,-13 Z'),
  earIn: new Path2D('M-7,-15 C-8,-21 -3,-22 -1,-17 Z'),
};
function drawCatFace(ctx, c, closed) {
  ctx.fillStyle = c.far; ctx.save(); ctx.translate(7, -1.5); ctx.fill(FACE.ear); ctx.restore();
  ctx.fillStyle = c.face; ctx.fill(FACE.skull);
  ctx.fillStyle = c.belly; ctx.fill(FACE.muzzle);
  ctx.fillStyle = c.nose; ctx.fill(FACE.nose);
  ctx.strokeStyle = c.nose; ctx.lineWidth = 1.3; ctx.lineCap = 'round'; ctx.stroke(FACE.mouth);
  ctx.beginPath();
  if (closed) { ctx.moveTo(6.5, -5); ctx.quadraticCurveTo(9.5, -3, 12.5, -5); ctx.stroke(); }
  else {
    ctx.fillStyle = c.eye; ctx.beginPath(); ctx.ellipse(9.8, -5.6, 3, 2.4, 0.25, 0, TAU); ctx.fill();
    ctx.fillStyle = c.nose; ctx.beginPath(); ctx.arc(10.6, -5.5, 1.5, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.moveTo(6.2, -7.4); ctx.quadraticCurveTo(10, -9.4, 13.4, -5.2); ctx.stroke();
  }
  ctx.lineCap = 'butt';
  ctx.fillStyle = c.face; ctx.fill(FACE.ear); ctx.fillStyle = c.nose; ctx.globalAlpha *= 0.55; ctx.fill(FACE.earIn); ctx.globalAlpha /= 0.55;
}

/* ======================================================================
 * 獅子
 * ====================================================================== */
const LION_ART = {
  body: new Path2D('M-66,-62 C-70,-82 -52,-92 -30,-89 C-8,-85 10,-84 28,-90 C46,-96 62,-88 66,-72 C70,-54 60,-40 42,-36 C20,-32 -8,-42 -30,-46 C-48,-46 -62,-48 -66,-62 Z'),
  back: new Path2D('M-64,-74 C-58,-87 -46,-90 -30,-87 C-8,-83 10,-82 28,-88 C38,-91 46,-91 52,-88'),
  belly: new Path2D('M-60,-48 C-30,-58 10,-52 62,-52 L64,-20 L-60,-20 Z'),
  muscle: new Path2D('M-34,-78 C-26,-68 -26,-56 -34,-48 M26,-78 C22,-66 24,-54 32,-46'),
};
const LION_GEO = { hip: 66, sh: 62, thigh: 37, shank: 31, upper: 32, fore: 34, drop: 35, headX: 82, headY: -92, headS: 1.08, shX0: 42, neckW: [25, 19, 13], hindW: [20, 12, 6, 5.4], foreW: [14, 9.5, 6.6, 6], tail: 78, tailW: [5, 3.2, 2.5, 2.2] };
const CUB_GEO = { ...LION_GEO, headX: 74, headY: -90, headS: 1.5, neckW: [24, 20, 16], hindW: [20, 13, 8, 7], foreW: [14, 11, 8, 7.4], tail: 62 };

class Lion extends Feline {
  constructor(world, opts) {
    super(world, opts);
    this.species = 'lion'; this.role = opts.role; // male / female / cub
    this.label = { male: '雄獅', female: '母獅', cub: '幼獅' }[opts.role];
    this.base = 50; this.geo = opts.role === 'cub' ? CUB_GEO : LION_GEO; this.art = LION_ART;
    this.extentBack = 132; this.extentFront = 114;
    this.wake = rand(0, 0.8); this._legSpots = new Float32Array(12);
  }

  think(dt) {
    const { climate } = this.world, mode = this.herd.mode, since = this.herd.since;
    let speed = this.base * climate.lion * this.pace * this.world.view.zoom;
    this.lane = this.homeLane;
    if (mode === 'rest') {
      // 每隻獅子錯開趴下/起身的時機
      if (this.state !== 'rest' && since > this.wake) this.setState('rest');
    } else if (this.state === 'rest' && since > this.wake) this.setState('walk');
    if (this.state !== 'rest') this.setStateQuiet(mode === 'rest' ? 'walk' : mode);
    const lying = this.state === 'rest';
    this.crouchGoal = lying ? 1 : climate.fear > 0.4 && climate.fear < 0.8 ? 0.22 : 0;
    this.headLow = approach(this.headLow, mode === 'patrol' || this.world.weather.current === 'heavy' || this.world.weather.current === 'snow' ? 0.8 : climate.fear * 0.5, 2, dt);
    if (lying) return 0;
    if (this.crouch > 0.5) return 0; // 先站起來再走
    return mode === 'patrol' ? speed * 0.62 : speed;
  }
  setStateQuiet(s) { if (this.state !== s) this.setState(s); }
  get sleeping() { return this.state === 'rest' && this.role !== 'male' && this.stateT > 1.6; }

  static mix(ctx, p) {
    return Feline.catCoat(ctx, p, {
      top: '#edc27a', mid: '#d69c50', low: '#c88c48',
      flat: { far: '#97662f', under: '#e7c084', belly: '#f3dcae', face: '#e2ad63', nose: '#43241a', eye: '#ffd65c', tail: '#c98f49', tuft: '#4f2b17', maneOut: '#54290f', maneMid: '#8a4a1c', maneIn: '#bb7430' },
    });
  }

  tailTip(ctx, c, x2, y2, x3, y3) {
    ctx.fillStyle = c.tuft; ctx.beginPath(); ctx.ellipse(x3, y3, 8, 4.6, Math.atan2(y3 - y2, x3 - x2), 0, TAU); ctx.fill();
  }

  mane(ctx, c, hx, hy, t) {
    if (this.role !== 'male') return;
    const wind = this.world.weather.wind;
    const layer = (cx, cy, rx, ry, color, n, seed) => {
      ctx.fillStyle = color; ctx.beginPath();
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * TAU, a2 = ((i - 0.5) / n) * TAU;
        const tip = 1.1 + 0.07 * Math.sin(i * 2.7 + seed), blow = Math.sin(t * 3 + i * 0.9) * 1.4 * (0.6 + wind) + wind * 3;
        const x = cx + Math.cos(a) * rx * 0.94, y = cy + Math.sin(a) * ry * 0.94;
        if (!i) ctx.moveTo(x, y);
        else ctx.quadraticCurveTo(cx + Math.cos(a2) * rx * tip * 1.12 + blow, cy + Math.sin(a2) * ry * tip * 1.12, x, y);
      }
      ctx.fill();
    };
    layer(hx - 24, hy + 17, 31, 37, c.maneOut, 13, 1);
    layer(hx - 16, hy + 9, 27, 29, c.maneMid, 12, 4);
    layer(hx - 7, hy + 3, 21, 21, c.maneIn, 11, 2);
  }
  face(ctx, c) { drawCatFace(ctx, c, this.sleeping || this.blinkT < 0); }

  get statusText() { return { walk: '群體移動', patrol: '慢速巡邏', rest: '趴下休息' }[this.state]; }
  currentMood() { return this.state === 'rest' ? 'sleepy' : this.herd.mode === 'patrol' ? 'alert' : super.currentMood(); }
  get headPoint() { return [82, -134 + this.crouch * 34]; }
}

/* ======================================================================
 * 豹
 * ====================================================================== */
const LEOPARD_ART = (() => {
  const body = new Path2D('M-66,-52 C-70,-70 -54,-78 -32,-76 C-8,-73 10,-72 30,-77 C48,-81 62,-74 64,-60 C66,-46 56,-36 40,-33 C18,-32 -8,-40 -30,-42 C-48,-42 -62,-42 -66,-52 Z');
  const rosettes = new Path2D(), spots = new Path2D(), rng = seeded(77);
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 14; col++) {
      const x = -66 + col * 9.8 + (row % 2) * 4.9 + rng(-1.4, 1.4), y = -75 + row * 7.6 + rng(-1.2, 1.2), r = rng(2.4, 3.1);
      if (row === 4) { blob(spots, x, y, 1.6, 1.4); continue; }
      const start = rng(TAU);
      for (let k = 0; k < 4; k++) { const a = start + k * 1.35; blob(rosettes, x + Math.cos(a) * r, y + Math.sin(a) * r * 0.82, 1.5, 1.2); }
    }
  }
  return {
    body, rosettes, spots,
    back: new Path2D('M-64,-62 C-58,-73 -46,-76 -32,-74 C-8,-71 10,-70 30,-75 C40,-77 46,-77 52,-74'),
    belly: new Path2D('M-60,-42 C-30,-51 10,-45 60,-44 L62,-20 L-60,-20 Z'),
    muscle: new Path2D('M-34,-68 C-27,-60 -27,-50 -35,-43 M28,-66 C24,-57 26,-48 33,-41'),
  };
})();
const LEOPARD_GEO = { hip: 56, sh: 53, thigh: 32, shank: 28, upper: 28, fore: 30, drop: 28, headX: 80, headY: -74, headS: 0.92, shX0: 44, neckW: [20, 15, 11.5], hindW: [17, 10, 5.2, 4.8], foreW: [12, 8, 5.6, 5.2], tail: 104, tailW: [4.6, 4, 3.8, 3.4] };

class Leopard extends Feline {
  constructor(world, opts) {
    super(world, opts);
    this.species = 'leopard'; this.label = '花豹';
    this.base = 92; this.geo = LEOPARD_GEO; this.art = LEOPARD_ART;
    this.extentBack = 150; this.extentFront = 108;
    this.wantsTree = opts.climb !== false; this.x0 = 0; this.l0 = 0; this._legSpots = new Float32Array(12);
    this.setState('stalk', rand(3, 5));
  }
  onLoop() {
    const { climate, weather } = this.world;
    // 雨天更愛躲上樹；龍捲風時完全不爬
    const p = weather.current === 'tornado' ? 0 : weather.current === 'heavy' || weather.current === 'thunder' ? 0.9 : 0.6 * climate.act;
    this.wantsTree = Math.random() < p;
    this.homeLane = rand(0.52, 1);
  }

  /** 樹上座標：主幹左緣、橫枝上緣（隨樹的縮放換算）。 */
  _perch() {
    const t = this.world.scenery.tree;
    return { trunkX: t.x - 13 * t.s, branchX: t.x + 74 * t.s, top: 183 * t.s, y: t.y, depth: t.depth };
  }

  think(dt) {
    const { climate, view } = this.world, s = this.scale, P = this._perch(), T = this.stateT;
    const cruise = this.base * climate.leopard * view.zoom * this.pace;
    const flee = climate.fear > 0.8;
    this.tailUp = approach(this.tailUp, this.state === 'dash' ? 1 : 0.25, 2, dt);
    let head = 0.25, crouch = 0, speed = cruise;
    const airborne = this.lift > 0 || this.state === 'mount';
    if (!airborne) this.lane = this.homeLane;

    switch (this.state) {
      case 'stalk': case 'walk': case 'dash': {
        const toTrunk = P.trunkX - this.x;
        const treeFree = !this.world.leopards.some((o) => o !== this && (o.lift > 0 || o.state === 'approach' || o.state === 'mount'));
        if (this.wantsTree && !flee && treeFree && toTrunk > 90 * s && toTrunk < 420) { this.setState('approach'); this.feel('alert'); break; }
        if (T > this.stateLen) this._roam(climate);
        if (this.state === 'stalk') { speed = cruise * 0.55; crouch = 0.42; head = 1; }
        if (this.state === 'dash') { speed = Math.min(cruise * 2.5, 330 * view.zoom); head = 0.1; }
        break;
      }
      case 'approach': {
        this.lane = P.depth + 0.015;
        const left = P.trunkX - 74 * s - this.x;
        speed = clamp(left * 1.6 + 34, 34, cruise); crouch = 0.2;
        if (flee) { this.setState('dash', 3); break; }
        if (left <= 1) { this.x0 = this.x; this.speed = 0; this.wantsTree = false; this.setState('mount'); }
        break;
      }
      /* --- 攀爬：平地 → 直立貼上樹幹 → 垂直上爬 → 翻上橫枝 --- */
      case 'mount': {
        const k = smooth(T / 0.55);
        this.angle = (-Math.PI / 2) * k; this.x = lerp(this.x0, P.trunkX, k); this.lift = lerp(0, 74 * s, k) + 0.01;
        this.phase += dt * 1.2; speed = 0;
        if (T >= 0.55) { this.setState('climb'); this.l0 = this.lift; }
        break;
      }
      case 'climb': {
        // 一段一段地往上攀，而不是等速滑行
        this.lift += (62 + 58 * Math.max(0, Math.sin(this.phase * TAU * 2))) * dt * view.zoom; this.phase += dt * 1.35; speed = 0;
        if (this.lift >= P.top - 34 * s) { this.setState('crest'); this.l0 = this.lift; }
        break;
      }
      case 'crest': {
        const k = smooth(T / 0.8);
        this.angle = (-Math.PI / 2) * (1 - k); this.lift = lerp(this.l0, P.top, smooth(T / 0.6)); this.x = lerp(P.trunkX, P.branchX, k);
        this.phase += dt; speed = 0; crouch = 0.3 * k;
        if (T >= 0.8) { this.setState('perch', rand(6, 10) * (climate.fear > 0.05 && !flee ? 1.4 : 1)); this.feel('sleepy', 4); this.angle = 0; }
        break;
      }
      case 'perch': {
        // 位置每幀由樹推算，視窗縮放時仍牢牢趴在樹枝上
        this.x = P.branchX; this.lift = P.top; this.depth = P.depth + 0.015; speed = 0; crouch = 1; head = 0.4;
        if (T > this.stateLen || (flee && T > 0.6)) { this.setState('leap'); this.x0 = this.x; this.l0 = this.lift; }
        break;
      }
      case 'leap': {
        const k = clamp(T / 0.8, 0, 1);
        this.speed = (220 * s) / 0.8; speed = this.speed; // 水平等速，由基底類別積分
        this.lift = Math.max(0, lerp(this.l0, 0, k * k) + Math.sin(Math.PI * k) * 16);
        this.angle = Math.sin(Math.PI * Math.min(1, k * 1.1)) * 0.34;
        this.phase += dt * 0.4; head = 0;
        if (k >= 1) { this.lift = 0; this.angle = 0; for (let i = 0; i < 5; i++) this.world.particles.puff(this.x + rand(-30, 40), this.groundY, 13); this.setState('dash', 1.6); }
        break;
      }
    }
    this.crouchGoal = crouch;
    this.dangle = approach(this.dangle, this.state === 'perch' && T > 0.5 ? 1 : 0, 3, dt);
    this.headLow = approach(this.headLow, head, 3, dt);
    return speed;
  }

  _roam(climate) {
    const r = Math.random(), act = climate.act;
    if (climate.fear > 0.8) this.setState('dash', rand(1.5, 3));
    else if (r < 0.2 + act * 0.16 + climate.fear * 0.4) { this.setState('dash', rand(0.9, 1.8)); this.feel(climate.fear > 0.4 ? 'scared' : 'alert'); }
    else if (r < 0.68) this.setState('stalk', rand(3, 6));
    else this.setState('walk', rand(3, 6));
  }

  static mix(ctx, p) {
    return Feline.catCoat(ctx, p, {
      top: '#f5c668', mid: '#e8a746', low: '#efc27c',
      flat: { far: '#a06a2a', under: '#fbe3b4', belly: '#fff0cf', face: '#efb557', nose: '#3a1e12', eye: '#d8f07a', tail: '#e0a147', spot: '#3d2212', tuft: '#2e190d' },
    });
  }

  pattern(ctx, c) { ctx.fillStyle = c.spot; ctx.fill(this.art.rosettes); ctx.fill(this.art.spots); }
  /** 近側大腿與肩膀會蓋住身體花紋，因此在腿之後再補一層，並沿腿部點上實心斑。 */
  legPattern(ctx, c) {
    const L = this._legSpots;
    ctx.fillStyle = c.spot;
    ctx.save(); ctx.clip(this.art.body); ctx.fill(this.art.rosettes); ctx.restore();
    ctx.beginPath();
    for (let leg = 0; leg < 12; leg += 6) {
      for (let k = 0; k < 9; k++) {
        const t = k / 8, seg = t < 0.5 ? 0 : 2, u = (t % 0.5) * 2, w = 5.5 * (1 - t) * (k % 2 ? 1 : -1) + (k % 3) - 1;
        const x = lerp(L[leg + seg], L[leg + seg + 2], u) + w, y = lerp(L[leg + seg + 1], L[leg + seg + 3], u), r = lerp(2.1, 1.2, t);
        ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU);
      }
    }
    ctx.fill();
  }
  /** 頸部斑點：隨頭部高低在肩與頭之間內插。 */
  mane(ctx, c, hx, hy) {
    ctx.fillStyle = c.spot; ctx.beginPath();
    for (let i = 0; i < 12; i++) {
      const t = 0.12 + (i >> 2) * 0.24 + (i & 1) * 0.08, o = (i & 3) * 0.5 - 0.72, w = lerp(17, 11, t);
      const x = lerp(48, hx - 4, t) + o * 3, y = lerp(-58, hy + 1, t) + o * w;
      ctx.moveTo(x + 1.9, y); ctx.ellipse(x, y, 1.9, 1.6, 0, 0, TAU);
    }
    ctx.fill();
  }
  tailTip(ctx, c, x2, y2, x3, y3) {
    ctx.fillStyle = c.spot; ctx.beginPath();
    for (let i = 0; i < 4; i++) { const t = 0.15 + i * 0.24, x = lerp(x2, x3, t), y = lerp(y2, y3, t); ctx.moveTo(x + 2.6, y); ctx.arc(x, y, 2.6, 0, TAU); }
    ctx.moveTo(x3 + 4, y3); ctx.arc(x3, y3, 4, 0, TAU); ctx.fill();
  }
  face(ctx, c) {
    drawCatFace(ctx, c, this.blinkT < 0 || (this.state === 'perch' && this.stateT > 2.5));
    ctx.fillStyle = c.spot; ctx.beginPath();
    for (const [x, y] of [[-6, -6], [-2, -10], [3, -12], [-7, 0], [-1, -3], [2, 3], [-4, 5], [6, -13]]) { ctx.moveTo(x + 1.3, y); ctx.arc(x, y, 1.3, 0, TAU); }
    ctx.fill();
  }

  get statusText() {
    return { stalk: '低身潛行', walk: '獨行', dash: '疾速奔跑', approach: '接近樹木', mount: '攀爬樹木', climb: '攀爬樹木', crest: '攀爬樹木', perch: '樹上休憩', leap: '躍下樹枝' }[this.state];
  }
  currentMood() {
    if (this.state === 'perch') return 'sleepy';
    if (this.state === 'stalk' && this.world.climate.fear < 0.3) return 'stalk';
    return super.currentMood();
  }
  get headPoint() { return [80, -112 + this.crouch * 24]; }
}

/* ======================================================================
 * 心情泡泡
 * ====================================================================== */
const MOOD_ICONS = {
  calm(c) { c.moveTo(-4.5, -1); c.quadraticCurveTo(-3, -3.4, -1.5, -1); c.moveTo(1.5, -1); c.quadraticCurveTo(3, -3.4, 4.5, -1); c.moveTo(-3, 2.6); c.quadraticCurveTo(0, 5, 3, 2.6); },
  happy(c) { c.moveTo(-2, 4); c.lineTo(-2, -4.5); c.lineTo(4, -5.6); c.lineTo(4, 2.6); c.moveTo(-2.2, 4); c.arc(-3.7, 4, 1.5, 0, TAU); c.moveTo(3.8, 2.8); c.arc(2.3, 2.8, 1.5, 0, TAU); },
  sleepy(c) { c.moveTo(-4.5, -0.5); c.lineTo(0, -0.5); c.lineTo(-4.5, 5); c.lineTo(0, 5); c.moveTo(1.4, -5.4); c.lineTo(4.8, -5.4); c.lineTo(1.4, -1.6); c.lineTo(4.8, -1.6); },
  alert(c) { c.moveTo(0, -5.5); c.lineTo(0, 1.4); c.moveTo(0, 4.9); c.lineTo(0, 5); },
  scared(c) { c.moveTo(-2.5, -5.5); c.lineTo(-2.5, 1.4); c.moveTo(-2.5, 4.9); c.lineTo(-2.5, 5); c.moveTo(2.5, -5.5); c.lineTo(2.5, 1.4); c.moveTo(2.5, 4.9); c.lineTo(2.5, 5); },
  thirsty(c) { c.moveTo(0, -5.8); c.bezierCurveTo(1.4, -3, 4.2, -0.6, 4.2, 1.9); c.arc(0, 1.9, 4.2, 0, Math.PI); c.bezierCurveTo(-4.2, -0.6, -1.4, -3, 0, -5.8); },
  cold(c) { for (let i = 0; i < 3; i++) { const a = (i * Math.PI) / 3 + Math.PI / 2, x = Math.cos(a) * 5.6, y = Math.sin(a) * 5.6; c.moveTo(-x, -y); c.lineTo(x, y); } },
  stalk(c) { c.moveTo(-5.5, 0); c.quadraticCurveTo(0, -5.6, 5.5, 0); c.quadraticCurveTo(0, 5.6, -5.5, 0); c.moveTo(1.5, 0); c.arc(0, 0, 1.5, 0, TAU); },
};
const MOOD_TONE = { calm: '#4c6a34', happy: '#b0581b', sleepy: '#55608e', alert: '#a5521a', scared: '#b22e28', thirsty: '#256f8c', cold: '#3b719e', stalk: '#6d4320' };

function drawMood(ctx, a, unit) {
  const show = Math.max(a.moodT, a.selected);
  if (show <= 0) return;
  const s = a.scale, h = a.headPoint, pop = Math.min(1, show * 3), r = Math.max(13, 7.5 * unit) * pop;
  const x = a.x + h[0] * s, y = a.groundY - a.lift + h[1] * s - r * 0.5;
  ctx.save(); ctx.translate(x, y); ctx.globalAlpha = pop;
  ctx.fillStyle = '#fff6e2';
  ctx.beginPath(); ctx.moveTo(-r * 0.34, r * 0.8); ctx.lineTo(-r * 0.1, r * 1.5); ctx.lineTo(r * 0.4, r * 0.8); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
  if (a.selected > 0) {
    // 點擊動物 → 顯示名稱與目前狀態
    const text = `${a.label} · ${a.statusText}`, f = Math.max(17, 12 * unit);
    ctx.font = `600 ${f}px "PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif`; ctx.textBaseline = 'middle';
    const w = ctx.measureText(text).width + f, flip = x + r + w > a.world.camera + a.world.view.w ? -1 : 1;
    const bx = flip > 0 ? r * 0.7 : -r * 0.7 - w;
    ctx.beginPath(); ctx.roundRect(bx, -f * 0.85, w, f * 1.7, f * 0.4); ctx.fill();
    ctx.fillStyle = '#3a2214'; ctx.fillText(text, bx + f * 0.55, f * 0.06);
    ctx.fillStyle = '#fff6e2'; ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
  }
  ctx.scale(r / 10, r / 10); ctx.strokeStyle = MOOD_TONE[a.mood]; ctx.lineWidth = 1.9; ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath(); MOOD_ICONS[a.mood](ctx); ctx.stroke();
  ctx.restore();
}
