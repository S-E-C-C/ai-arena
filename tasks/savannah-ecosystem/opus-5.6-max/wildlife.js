'use strict';
/* ==========================================================================
 * wildlife.js — 族群行為
 *   行為係數表   季節 × 天氣 → 速度、凝聚、休息、動作頻率…（一眼可查、方便調整）
 *   Herd         一群（或一隻獨行的豹）的步調、隊形、路線、休息與飲水決策
 *   Wildlife     建立所有動物、分派事件、提供動物需要的共用服務
 *
 * 行為係數會平滑趨近新值，所以切換天氣或季節時，動物是「漸漸」改變步調，
 * 位置與相位完全不受影響。
 * ========================================================================== */
(() => {
  const { TAU, clamp, lerp, damp, smooth, rand } = SV;

  // ---------------------------------------------------------------- 行為係數
  // pace 步速、flee 奔逃時相對於平常步速的倍率、bond 群聚程度、rest 休息傾向、act 特殊動作頻率
  // play 噴灑的機率、thirst 飲水傾向、climb 爬樹傾向、stealth 潛行（相對於直接衝刺）的機率
  const BASE = {
    lion: { pace: 27, flee: 3.2, bond: 1, rest: 1, act: 1 },
    elephant: { pace: 22, flee: 2.3, bond: 1, act: 1, play: 0.45, thirst: 1 },
    leopard: { pace: 31, flee: 3.4, bond: 1, rest: 1, act: 1, climb: 1, stealth: 0.62 },
  };
  const SEASON = {
    // 乾季：保存體力、群體靠攏、更常休息與找水
    dry: {
      lion: { pace: 0.88, bond: 1.35, rest: 1.7, act: 0.8 },
      elephant: { pace: 0.9, bond: 1.35, thirst: 1.7, act: 0.85, play: 0.9 },
      leopard: { pace: 0.9, rest: 1.25, act: 0.8, climb: 1.25 },
    },
    // 濕季：食物充足、活動力高、隊形鬆散
    wet: {
      lion: { pace: 1.2, bond: 0.7, rest: 0.45, act: 1.5 },
      elephant: { pace: 1.18, bond: 0.72, thirst: 0.8, act: 1.7, play: 1.35 },
      leopard: { pace: 1.2, rest: 0.8, act: 1.6, climb: 0.8 },
    },
  };
  const WEATHER = {
    sunny: { lion: {}, elephant: {}, leopard: {} },
    // 雨：大象愛玩水；獅子煩躁、常甩水；豹傾向上樹避雨
    rain: {
      lion: { pace: 0.86, bond: 1.15, rest: 0.4 },
      elephant: { pace: 1.08, act: 1.7, play: 1.35, thirst: 0.5 },
      leopard: { pace: 0.92, climb: 1.7, rest: 1.3 },
    },
    // 豪雨：低頭緩行、彼此靠攏
    heavy: {
      lion: { pace: 0.7, bond: 1.5, rest: 0.5 },
      elephant: { pace: 0.76, bond: 1.35, act: 0.5, play: 0.3, thirst: 0 },
      leopard: { pace: 0.76, climb: 2.8, rest: 1.6, act: 0.5 },
    },
    // 雪：最慢、最緊密，靠體溫取暖
    snow: {
      lion: { pace: 0.66, bond: 1.7, rest: 0.6 },
      elephant: { pace: 0.7, bond: 1.7, act: 0.7, thirst: 0 },
      leopard: { pace: 0.72, climb: 0.6, act: 0.6 },
    },
    // 雷暴：焦躁快走、不休息；象群把幼象夾在中間；豹遠離高樹
    thunder: {
      lion: { pace: 1.4, bond: 1.35, rest: 0 },
      elephant: { pace: 1.35, bond: 1.8, act: 0.6, play: 0, thirst: 0 },
      leopard: { pace: 1.4, climb: 0, act: 1.3 },
    },
    // 龍捲風：全面戒備，步速最快
    tornado: {
      lion: { pace: 1.65, bond: 1.15, rest: 0 },
      elephant: { pace: 1.85, bond: 1.45, act: 0.4, play: 0, thirst: 0 },
      leopard: { pace: 1.7, climb: 0, act: 1.6 },
    },
  };

  // ---------------------------------------------------------------- 編制
  // at：起始位置（畫面寬度比例）。同種的兩群相隔約半圈，任何時刻都至少有一群在畫面內
  // 必須由體型大的物種排到小的：相遇時，排在後面的讓路給前面的（見 Herd.findWalls）
  const ROSTER = [
    {
      species: 'elephant', at: 0.4, z: 0.13, lane: [0.03, 0.18],
      members: [
        { name: 'Mosi', dx: 84, dz: 0, size: 1 },
        { name: 'Tano', dx: 0, dz: 0.035, size: 0.56, young: true },
        { name: 'Bahati', dx: -82, dz: -0.02, size: 0.93 },
      ],
    },
    {
      species: 'elephant', at: -0.16, z: 0.07, lane: [0.03, 0.18],
      members: [
        { name: 'Jabali', dx: 62, dz: 0.02, size: 1.06, sex: 'm' },
        { name: 'Neema', dx: -66, dz: -0.02, size: 0.92 },
      ],
    },
    {
      species: 'lion', at: 0.53, z: 0.72, lane: [0.68, 0.86],
      members: [
        { name: 'Jabari', dx: 74, dz: 0.05, sex: 'm', size: 1.04 },
        { name: 'Zuri', dx: -14, dz: -0.08, size: 0.94 },
        { name: 'Kito', dx: -52, dz: 0.09, size: 0.5, young: true },
      ],
    },
    {
      species: 'lion', at: 0.02, z: 0.78, lane: [0.68, 0.86],
      members: [
        { name: 'Dume', dx: 46, dz: 0.05, sex: 'm', size: 1 },
        { name: 'Nuru', dx: -46, dz: -0.06, size: 0.94 },
      ],
    },
    { species: 'leopard', at: 0.13, z: 0.46, lane: [0.43, 0.97], members: [{ name: 'Kivuli', dx: 0, dz: 0, size: 0.98, climbCool: 0 }] },
    { species: 'leopard', at: 0.75, z: 0.97, lane: [0.43, 0.97], members: [{ name: 'Usiku', dx: 0, dz: 0, size: 0.94, climbCool: 16 }] },
    { species: 'leopard', at: 0.94, z: 0.6, lane: [0.43, 0.97], members: [{ name: 'Chui', dx: 0, dz: 0, size: 0.96, climbCool: 8 }] },
  ];
  const CLASSES = { lion: SV.Lion, elephant: SV.Elephant, leopard: SV.Leopard };
  // 左右兩側留在畫面外的距離：要藏得住前伸的象鼻與拖在後面的尾巴，並包含鏡頭漂移的幅度；
  // 太短的話，動物會在邊緣突然出現或消失
  const MARGIN = 170;

  // ---------------------------------------------------------------- 路線（深度）的選擇，見 Herd.chooseLane
  // room  希望留出的深度間隔            weight  間隔不足時的代價
  // free  留出這麼多就不必再減速          past    並排超過這個長度也不再減速
  // far → near  距離在這之間縮短時，在意的程度由 0 升到 1    cross  從正前方橫越的代價
  const AVOID_STORM = { room: 0.36, weight: 12, free: 0.3, past: 90, far: 250, near: 60, cross: 10 };
  const AVOID_HERD = { room: 0.22, weight: 12, free: 0.15, past: 40, far: 130, near: 10, cross: 2 };
  // 同種之間只是盡量不並行；代價很低，才不會為了避開同類而闖進獅群的路線
  const AVOID_KIN = { room: 0.17, weight: 2, free: 0.05, past: 0, far: 130, near: 10, cross: 0 };
  const LANES_TRIED = 24; // 候選路線的數量
  const BODY = { elephant: 78, lion: 52, leopard: 52 }; // 半身長（本地單位），用來判斷兩群會不會首尾相疊

  // ======================================================================
  // Herd
  // ======================================================================
  class Herd {
    constructor(world, cfg) {
      this.world = world;
      this.species = cfg.species;
      this.lane = cfg.lane;
      this.x = world.view.W * cfg.at; // 隊伍錨點（旅程座標，只增不減）
      this.z = cfg.z; // 目前打算走的路線（深度）
      this.wantZ = cfg.z; // 沒有障礙時想走的路線
      this.mid = cfg.z; // 成員實際所在深度的中央，與範圍的半寬，見 surveyDepth
      this.half = 0;
      this.walls = []; // 附近的障礙，見 findWalls
      this.brake = 1; // 還沒和障礙錯開時的減速倍率
      this.steady = 0; // 大於 0 時維持目前路線、不換線
      this.halfLength = Math.max(...cfg.members.map((m) => Math.abs(m.dx)));
      this.profile = world.profiles[cfg.species];
      this.cruise = BASE[cfg.species].pace; // 目前情境下的步速
      this.pace = this.cruise; // 實際採用的步速（可能因排隊離場而放慢）
      this.v = this.pace * 0.8;
      this.spread = 1;
      this.sync = 1; // 間距修正：太靠近前一群就放慢，落後就加快
      this.alarm = 0;
      this.mode = 'travel'; // travel | rest | drink
      this.modeTime = 0;
      this.need = cfg.species === 'lion' ? rand(9, 20) : 1.5; // 距離下一次休息 / 飲水的倒數
      this.laneClock = rand(8, 16);
      this.solo = cfg.members.length === 1;
      this.members = cfg.members.map((m) => {
        const a = new CLASSES[cfg.species](m, world);
        a.herd = this;
        a.slot = { dx: m.dx, dz: m.dz };
        a.x = this.x + m.dx;
        a.z = clamp(this.z + m.dz, this.lane[0], this.lane[1]);
        a.v = this.v;
        return a;
      });
    }
    get wrapX() {
      return SV.wrap(this.x, this.world.margin, this.world.loop);
    }

    setMode(mode, seconds = 0) {
      this.mode = mode;
      this.modeTime = seconds;
    }
    /** 環境改變時恢復行進：休息或喝水中的群體會起身繼續走，不會因切換而停下 */
    resume(grace) {
      if (this.mode !== 'travel') this.setMode('travel');
      this.need = Math.max(this.need, grace);
    }

    update(dt, env) {
      const { world, profile: P } = this;
      const { view } = world;
      const B = BASE[this.species];
      this.alarm = 0;
      for (const m of this.members) this.alarm = Math.max(this.alarm, m.fear);

      this.spread = damp(this.spread, clamp(1 / P.bond, 0.64, 1.32), 0.9, dt);
      // 平常步速由季節與天氣決定；受驚時改以奔逃速度為準，兩者取大而不相乘，速度才不會失控
      const stroll = P.pace * this.sync;
      this.cruise = B.pace * view.laneScale(this.z) * lerp(stroll, Math.max(stroll, B.flee), this.alarm);
      this.pace = this.cruise * (this.solo ? 1 : this.takeTurns());

      // 緩慢換線
      this.laneClock -= dt;
      this.steady -= dt;
      if (this.steady > 0) this.wantZ = this.z; // 有動物正在繞過這一群，先維持路線
      else if (this.laneClock < 0) {
        this.laneClock = rand(11, 20);
        this.wantZ = rand(this.lane[0], this.lane[1]);
      }
      this.surveyDepth();
      let goal = clamp(this.wantZ, this.lane[0], this.lane[1]);
      if (this.species === 'elephant') goal = this.seekWater(dt, env, goal);
      const lane = this.chooseLane(goal);
      const astray = Math.abs(this.z - goal) > 0.2; // 剛繞完道，離自己的路線還很遠
      const rate = lane !== goal ? 0.2 : astray ? 0.1 : 0.028;
      this.z += clamp((lane - this.z) * 1.1, -rate, rate) * dt * (this.mode === 'travel' ? 1 : 0.4);
      // 路線不能超前成員太多：腳步跟不上就等一等；豹剛從樹上下來時，也會由樹下重新出發
      this.z = clamp(this.z, this.mid - 0.14, this.mid + 0.14);

      this.v = damp(this.v, this.mode === 'travel' ? this.pace * this.brake : 0, 1.6 + this.alarm * 2, dt);
      if (this.solo) this.x = this.members[0].x;
      else this.x += this.v * dt;

      if (this.species === 'lion') this.considerRest(dt, env);
      if (this.mode !== 'travel') {
        this.modeTime -= dt;
        if (this.modeTime <= 0 || this.alarm > 0.3) {
          this.setMode('travel');
          this.need = rand(20, 34);
        }
      }
    }

    /**
     * 輪流離場：奔逃、休息都會打亂兩群之間的間距，因此走近右緣時若同種的另一群
     * 還沒回到畫面，就先放慢等候；畫面上隨時都至少留有一群。花豹的對應規則見 Leopard.mustWait。
     * @returns {number} 步速倍率
     */
    takeTurns() {
      const { view, byspecies } = this.world;
      const edge = view.W - 220;
      const here = this.onStage;
      for (const o of byspecies[this.species]) {
        if (o === this) continue;
        if (here === 0) return o.wrapX > edge ? 1.6 : 1; // 對方正在等，場外加快腳步
        if (this.wrapX > edge && (o.onStage < 2 || o.wrapX > this.wrapX)) return 0.3;
      }
      return 1;
    }
    /** 目前看得見的成員數 */
    get onStage() {
      let n = 0;
      for (const m of this.members) if (m.visible) n++;
      return n;
    }

    /** 量出成員此刻實際佔據的深度範圍；繞道途中會落後於 z（打算走的路線），錯身時要以實際位置為準 */
    surveyDepth() {
      let lo = 1;
      let hi = 0;
      for (const m of this.members) {
        lo = Math.min(lo, m.z);
        hi = Math.max(hi, m.z);
      }
      this.mid = (lo + hi) / 2;
      this.half = (hi - lo) / 2;
    }
    /** 由隊伍中心到前後兩端的長度 */
    get reach() {
      return this.halfLength * this.spread + BODY[this.species] * this.world.view.laneScale(this.z);
    }
    /** 成員的落腳深度：平時不超出這一群的路線範圍；繞道時範圍跟著放寬，隊形才不會被壓成一直線 */
    slotZ(dz) {
      const [a, b] = this.lane;
      const lo = a - Math.max(0, a - this.z) * 1.3;
      const hi = b + Math.max(0, this.z - b) * 1.3;
      return clamp(this.z + dz, Math.max(0.01, lo), Math.min(0.98, hi));
    }

    /**
     * 找出需要錯開的障礙：龍捲風、附近體型較大的群體（花豹讓獅群與象群，獅群讓象群），
     * 以及編制中排在自己前面的同類。
     * half 是雙方隊伍在深度上的半寬，間隔要從最外側的成員算起；gap 是自己的前緣到對方的距離，
     * 負值表示已經並排；near 是逼近的程度：0 = 還很遠，1 = 近在眼前。
     */
    findWalls() {
      const { walls, world } = this;
      const add = (z, half, gap, kind) => walls.push({ z, half: half + this.half, gap, kind, near: 1 - smooth(kind.near, kind.far, gap) });
      walls.length = 0;
      const T = world.tornado;
      if (T && T.power >= 0.25) {
        const ahead = T.x - this.wrapX;
        if (ahead < 280 + this.reach && ahead > -40 - this.reach) add(T.z, 0, ahead - this.reach, AVOID_STORM);
      }
      for (const o of world.herds) {
        if (o === this) break; // 編制由大排到小，之後的都不必讓
        const ahead = this.gapTo(o);
        const touch = this.reach + o.reach;
        if (ahead > touch + 170 || ahead < -touch - 30) continue;
        o.steady = 0.5; // 被繞過的一方不換線，雙方才不會一直互相閃躲
        add(o.mid, o.half, ahead - touch, o.species === this.species ? AVOID_KIN : AVOID_HERD);
      }
      return walls;
    }

    /**
     * 挑路線：在深度軸上替整群找一條走得通的路。
     *
     * 每條候選路線的代價 = 偏離原本路線的距離
     *                    + 與各障礙的間隔不足的程度（平方，越靠近懲罰越重）
     *                    + 必須越過障礙才到得了的懲罰（越逼近越重，因此已經並排時不會臨時改走另一側）
     * 取代價最小的一條。空間不夠時代價會平均分攤，所以龍捲風逼近、所有動物擠在一起時，
     * 牠們仍會各走各的路線，只是彼此靠得近一些。
     * 還沒錯開之前先放慢（但不停下），省下的前進速度會轉成橫移（見 Animal.move）。
     * @returns {number} 建議的深度
     */
    chooseLane(goal) {
      const walls = this.findWalls();
      this.brake = 1;
      if (!walls.length) return goal;
      const wide = walls.some((w) => w.kind === AVOID_STORM); // 只有龍捲風擋路時，才會離開自己的路線範圍
      const lo = wide ? 0.02 : Math.max(0.02, this.lane[0] - 0.03);
      const hi = wide ? 0.98 : Math.min(0.98, this.lane[1] + 0.03);
      const lacking = (z, w, room) => Math.max(0, 1 - Math.max(0, Math.abs(z - w.z) - w.half) / room);
      let best = goal;
      let least = Infinity;
      for (let i = 0; i <= LANES_TRIED; i++) {
        const z = i ? lerp(lo, hi, (i - 1) / (LANES_TRIED - 1)) : goal;
        let cost = Math.abs(z - goal);
        for (const w of walls) {
          const lack = lacking(z, w, w.kind.room);
          cost += lack * lack * w.kind.weight;
          if ((z - w.z) * (this.z - w.z) < 0) cost += 0.5 + w.near * w.kind.cross;
        }
        if (cost < least) {
          least = cost;
          best = z;
        }
      }
      for (const w of walls) {
        if (w.gap < -w.kind.past) continue; // 已經並排或超過就不再減速，儘快通過
        this.brake = Math.min(this.brake, 1 - 0.75 * lacking(this.mid, w, w.kind.free) * w.near);
      }
      return best;
    }

    /** 獅群：累了就找地方趴下；乾季正午若剛好走到樹蔭，會提早休息 */
    considerRest(dt, env) {
      if (this.mode !== 'travel') return;
      const { view, scenery } = this.world;
      const x = this.wrapX;
      let tired = this.profile.rest;
      if (env.heat > 0.5) for (const t of scenery.trees) if (Math.abs(t.x + 30 - x) < 70) tired *= 3;
      this.need -= dt * tired;
      const room = x > view.W * 0.2 && x < view.W * 0.72;
      const awake = this.world.byspecies.lion.every((h) => h.mode !== 'rest'); // 兩群輪流休息，草原上才一直有動靜
      if (this.need < 0 && room && awake && this.alarm < 0.1 && this.profile.rest > 0.1 && Math.abs(this.sync - 1) < 0.22) {
        this.setMode('rest', rand(6, 9.5) * clamp(this.profile.rest, 0.7, 1.45));
        const lead = this.members[0];
        this.world.bus.emit('note', { zh: env.heat > 0.6 ? `${lead.name} 的獅群趴下避開正午烈日` : `${lead.name} 的獅群停下來歇息`, key: 'rest' });
      }
    }

    /** 象群：口渴時沿途靠向水塘，抵達後停在岸邊依序喝水 */
    seekWater(dt, env, goal) {
      const { pond } = this.world.scenery;
      this.need -= dt * this.profile.thirst;
      const gap = pond.x - this.wrapX;
      const thirsty = this.need < 0 && this.profile.thirst > 0.2 && this.alarm < 0.1;
      if (this.mode === 'drink') return pond.bankZ;
      if (thirsty && gap > -8 && gap < 260) {
        if (gap < 6) this.setMode('drink', rand(12, 17));
        return pond.bankZ;
      }
      return goal;
    }

    /** 與另一群的水平距離（對方在前方為正）；取最短的一側，跨越左右接縫也正確 */
    gapTo(other) {
      const L = this.world.loop;
      return SV.mod(other.x - this.x + L / 2, L) - L / 2;
    }

    /** 走到深度 z 的路上沒有獅群擋著（花豹選樹時使用） */
    clearOfLions(z) {
      for (const h of this.world.byspecies.lion) {
        const gap = this.gapTo(h);
        if (gap > -200 && gap < 360 && (h.mid - z) * (h.mid - this.z) <= 0) return false;
      }
      return true;
    }
  }

  // ---------------------------------------------------------------- 心情與狀態文字
  const MOODS = {
    calm: '平靜', sleepy: '慵懶', scared: '驚慌', drink: '解渴', happy: '愉快', cold: '怕冷', hot: '燥熱',
    nervous: '不安', grumpy: '煩躁', proud: '威風', playful: '嬉戲', content: '愜意', focused: '專注',
  };
  const STATES = {
    walk: '巡行', rest: '趴臥休息', roar: '吼叫', shake: '甩乾毛髮', flee: '奔離危險', drink: '汲水', trumpet: '抬鼻嗅聞',
    bathe: '噴灑沐浴', prowl: '巡行', stalk: '潛行', dash: '衝刺', seek: '走向大樹', climb: '爬樹', perch: '枝上休息', leap: '躍下',
  };
  // 圖示以 16×16 為單位；f = 填滿，其餘為描邊
  const ICONS = {
    sleepy: ['M3.4 4.4h4.4L3.4 9.6h4.4M9.4 8h3.4l-3.4 4h3.4'],
    scared: ['M8 3v6.2M8 12.4v.3'],
    drink: ['M8 2.4c2.7 3.5 4.1 5.5 4.1 7.4a4.1 4.1 0 0 1-8.2 0C3.9 7.9 5.3 5.9 8 2.4z', 'f'],
    happy: ['M6.2 11.8V4.2l6-1.4v7.4M6.2 11.8a1.9 1.5 0 1 1-3.8 0 1.9 1.5 0 0 1 3.8 0zM12.2 10.2a1.9 1.5 0 1 1-3.8 0 1.9 1.5 0 0 1 3.8 0z'],
    cold: ['M8 2.6v10.8M3.3 5.3l9.4 5.4M12.7 5.3l-9.4 5.4M6.4 3.8L8 5.2l1.6-1.4M6.4 12.2L8 10.8l1.6 1.4'],
    hot: ['M8 5.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6zM8 1.9v1.2M8 12.9v1.2M1.9 8h1.2M12.9 8h1.2M3.7 3.7l.9.9M11.4 11.4l.9.9M12.3 3.7l-.9.9M4.6 11.4l-.9.9'],
    nervous: ['M2.4 8.6l2-3 2.4 5 2.4-5 2.4 5 2-3'],
    grumpy: ['M3.8 4.8l2.9 1.5M12.2 4.8L9.3 6.3M4.8 11.8c1.9-2 4.5-2 6.4 0'],
    proud: ['M3 6.4v3.2h2l3.2 2.6V3.8L5 6.4zM10.6 6.2c.9 1.1.9 2.5 0 3.6M12.5 4.6c1.7 2 1.7 4.8 0 6.8'],
    playful: ['M8 2.3l1.7 3.6 3.9.5-2.9 2.7.8 3.9L8 11.1 4.5 13l.8-3.9L2.4 6.4l3.9-.5z', 'f'],
    content: ['M8 13C3.7 10.1 2.5 7.6 3.3 5.5 4.1 3.5 6.8 3.3 8 5.6c1.2-2.3 3.9-2.1 4.7-.1.8 2.1-.4 4.6-4.7 7.5z', 'f'],
    focused: ['M1.9 8c2.7-4.3 9.5-4.3 12.2 0-2.7 4.3-9.5 4.3-12.2 0zM8 6.4a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2z'],
  };
  const PATHS = {};
  for (const k in ICONS) PATHS[k] = { d: new Path2D(ICONS[k][0]), fill: ICONS[k][1] === 'f' };

  // ======================================================================
  // Wildlife
  // ======================================================================
  class Wildlife {
    constructor({ view, bus, particles, scenery, env }) {
      Object.assign(this, { view, bus, particles, scenery, env });
      this.margin = MARGIN;
      this.loop = view.W + MARGIN * 2;
      this.tornado = null;
      this.showMoods = true;
      this.focus = null; // 目前被指到的動物

      this.profiles = {};
      for (const s in BASE) this.profiles[s] = this.blendProfile(s, {}, 1);

      this.herds = ROSTER.map((cfg) => new Herd(this, cfg));
      this.byspecies = { lion: [], elephant: [], leopard: [] };
      for (const h of this.herds) this.byspecies[h.species].push(h);
      this.animals = this.herds.flatMap((h) => h.members);
      this.stagger();

      this.birds = new SV.BirdFlock(this);
      this.far = [new SV.FarHerd(this, 'giraffe', 3, view.W * 0.92), new SV.FarHerd(this, 'wildebeest', 9, view.W * 0.34)];
      this.oxpecker = new SV.Oxpecker(this.animals[0]);
      this.boxes = [];
      this.tip = { x: 0, y: 0 };

      bus.on('weather', () => this.onChange());
      bus.on('season', () => this.onChange());
      bus.on('strike', (e) => this.onStrike(e));
    }

    /** 讓同群成員的步伐與眨眼錯開 */
    stagger() {
      this.animals.forEach((a, i) => {
        a.phase = (i * 0.37) % 1;
        a.place();
        a.updatePose(0, this.env);
        a.measure();
      });
    }

    // ------------------------------------------------------------ 行為係數
    /** 以乘法合成：基礎 × 季節（依 blend 內插）× 天氣，再平滑趨近 */
    blendProfile(species, prev, k) {
      const base = BASE[species];
      const dry = SEASON.dry[species];
      const wet = SEASON.wet[species];
      const w = WEATHER[this.env.weather][species];
      for (const key in base) {
        const goal = base[key] * lerp(dry[key] ?? 1, wet[key] ?? 1, this.env.seasonBlend) * (w[key] ?? 1);
        // pace 與 flee 在 Herd 中會再乘上 BASE，這裡只保留倍率
        const norm = key === 'pace' || key === 'flee' ? goal / base[key] : goal;
        prev[key] = prev[key] === undefined ? norm : lerp(prev[key], norm, k);
      }
      return prev;
    }

    /** 同種群體之間保持等距，確保畫面上隨時都看得到每一種動物；對豹而言就是領域距離 */
    balance(dt) {
      const L = this.loop;
      for (const s in this.byspecies) {
        const list = this.byspecies[s];
        for (const h of list) {
          let ahead = L;
          let behind = L;
          for (const o of list) {
            if (o === h) continue;
            const d = SV.mod(o.x - h.x, L);
            ahead = Math.min(ahead, d);
            behind = Math.min(behind, L - d);
          }
          const err = (ahead - behind) / L;
          h.sync = damp(h.sync, 1 + clamp(err * 1.1, -0.42, 0.42), 0.7, dt);
        }
      }
    }

    // ------------------------------------------------------------ 事件反應
    onChange() {
      for (const h of this.herds) h.resume(5);
      for (const a of this.animals) {
        a.bubbleTime = 0;
        a.nextAct = Math.max(a.nextAct, rand(1, 4));
        if (a.state === 'perch') a.span = Math.min(a.span, a.fsm.time + rand(1.2, 3)); // 天色一變，樹上的豹也會下來
      }
    }
    onStrike({ x, z, ground }) {
      for (const a of this.animals) {
        const d = Math.hypot(a.wrapX - x, (a.z - z) * 210);
        a.shock = Math.max(a.shock || 0, ground ? (1 - smooth(70, 460, d)) * 0.85 : 0.2);
      }
    }

    // ------------------------------------------------------------ 更新
    /**
     * 視窗改變時保留每群在畫面上的相對位置，不重置。
     * 畫面內的部分依寬度比例換算；畫面外的部分保持與邊緣的距離，
     * 剛要進場的群體才不會因為比例放大而越過接縫、跑到另一側。
     */
    resize() {
      const { view } = this;
      const old = this.loop;
      const oldW = old - MARGIN * 2;
      this.loop = view.W + MARGIN * 2;
      const k = view.W / oldW;
      if (Math.abs(k - 1) < 0.001) return;
      for (const h of this.herds) {
        const at = SV.wrap(h.x, MARGIN, old);
        const to = at < 0 ? at : at > oldW ? at - oldW + view.W : at * k;
        const shift = to - h.x;
        for (const m of h.members) {
          m.x += shift;
          if (m.from !== undefined) m.from += shift; // 攀爬或跳躍中的起點
          m.place();
          m.measure();
        }
        h.x += shift;
      }
      this.birds.x *= k;
      for (const f of this.far) f.x *= k;
    }

    update(dt, env) {
      const k = 1 - Math.exp(-1.1 * dt);
      for (const s in this.profiles) this.blendProfile(s, this.profiles[s], k);
      this.balance(dt);
      for (const h of this.herds) h.update(dt, env);
      this.oxpecker.update(dt, env); // 先於宿主更新，邊界框才會包含牠這一幀的位置
      for (const a of this.animals) {
        a.shock = Math.max(0, (a.shock || 0) - dt * 0.55);
        a.threat = Math.max(a.shock, this.tornado ? this.tornado.threatTo(a) : 0);
        a.update(dt, env);
      }
      this.birds.update(dt, env);
      for (const f of this.far) f.update(dt, env);
    }

    /** 目前最慢的群體步速（不含排隊離場的減速）；龍捲風以此決定自己的速度上限 */
    slowestPace() {
      let v = Infinity;
      for (const h of this.herds) v = Math.min(v, h.cruise);
      return v;
    }

    /**
     * 所有活物的即時邊界框，供閃電安全區使用（沿用既有物件，不配置記憶體）。
     * 主角不論是否在畫面內都列入：在左緣外的那一隻，可能正要跑進來。
     */
    hazards() {
      const list = this.boxes;
      list.length = 0;
      for (const a of this.animals) {
        a.box.v = a.v;
        list.push(a.box);
      }
      if (this.birds.onStage) list.push(this.birds.box);
      for (const f of this.far) if (f.onStage) list.push(f.box);
      return list;
    }

    visibleCount(species) {
      let n = 0;
      for (const a of this.animals) if (a.species === species && a.visible) n++;
      return n;
    }

    // ------------------------------------------------------------ 動物需要的特效服務
    onStep(a, x, y, env) {
      const { particles: fx, view } = this;
      const heavy = a.species === 'elephant' ? 1.7 : 1;
      const r = 3.6 * a.s * heavy;
      const wx = x + view.parallax(a.z);
      if (env.snowCover > 0.3) {
        fx.print.stamp(0, wx, y, a.z, r, 15);
        if (a.run > 0.3 || heavy > 1) fx.puff.puff(2, x, y - 1, r * 0.9, rand(-10, 4), -rand(4, 12), 0.7, 0.55);
      } else if (this.scenery.inWater(wx, y)) {
        fx.ripple.ring(x, y, 11 * a.s * heavy, 0.9);
        for (let i = 0; i < 4; i++) fx.drop.toss(0, x + rand(-3, 3), y - 1, rand(-34, 34), -rand(36, 82) * a.s, 1.4, y + 1);
      } else if (env.groundWater > 0.3) {
        fx.print.stamp(1, wx, y, a.z, r * 0.9, 9);
      } else if (env.seasonBlend < 0.65 && env.wet < 0.4) {
        const kick = a.run * 0.5 + (heavy > 1 ? 0.2 : 0.08);
        if (kick > 0.12) fx.puff.puff(0, x, y - 1, r * (0.9 + a.run), rand(-20, -2), -rand(4, 13), 0.75 + a.run * 0.3, Math.min(0.8, 0.3 + kick));
      }
    }
    onBreath(a) {
      const x = a.sx + (a.head.x + 24) * a.s;
      const y = a.sy - a.elev + (a.head.y + 6) * a.s;
      this.particles.puff.puff(1, x, y, 2.4 * a.s + 1, rand(8, 18), -rand(2, 7), 1.15, 0.5);
    }
    onShake(a, dt) {
      if (Math.random() > dt * 95) return;
      const x = a.sx + (a.head.x + rand(-24, 12)) * a.s;
      const y = a.sy + (a.head.y + rand(-18, 16)) * a.s;
      this.particles.drop.toss(0, x, y, rand(-105, 105), -rand(20, 120), 1.3, a.sy + 4);
    }
    onSpray(a, dt) {
      const env = this.env;
      const kind = env.snowCover > 0.35 ? 2 : env.groundWater > 0.2 || env.seasonBlend > 0.5 ? 0 : 1;
      const p = a.trunkTip(this.tip);
      let n = dt * 100;
      while (n > Math.random()) {
        n--;
        this.particles.drop.toss(kind, p.x, p.y, -rand(12, 105) * a.s, -rand(50, 165) * a.s, 1.6, a.sy - rand(0, 86) * a.s);
      }
      if (kind === 1 && Math.random() < dt * 16) this.particles.puff.puff(0, p.x - rand(0, 40) * a.s, p.y + rand(-6, 20), 6 * a.s, -rand(8, 30), rand(-4, 12), 1.2, 0.6);
    }
    onSip(a, dt, phase) {
      const p = a.trunkTip(this.tip);
      if (phase === 'dip') {
        if (Math.random() < dt * 3.4) this.particles.ripple.ring(p.x, p.y + 2, rand(9, 17) * a.s, 1.2);
      } else if (Math.random() < dt * 15) this.particles.drop.toss(0, p.x + rand(-2, 2), p.y, rand(-8, 8), rand(0, 24), 1.4, a.sy);
    }
    onLand(a) {
      const env = this.env;
      const kind = env.snowCover > 0.3 ? 2 : 0;
      for (let i = 0; i < 7; i++) {
        if (env.groundWater > 0.3) this.particles.drop.toss(0, a.sx + rand(-14, 24), a.sy, rand(-70, 70), -rand(30, 90), 1.4, a.sy + 2);
        else this.particles.puff.puff(kind, a.sx + rand(-14, 26) * a.s, a.sy - 1, rand(4, 8) * a.s, rand(-46, 30), -rand(4, 18), 0.95, 0.75);
      }
    }

    // ------------------------------------------------------------ 指認與標示
    /** 找出指標下的動物；小尺寸預覽時放寬命中範圍，手指也點得到 */
    pick(x, y, slack) {
      let best = null;
      let bestD = Infinity;
      for (const a of this.animals) {
        const b = a.box;
        if (x < b.x0 - slack || x > b.x1 + slack || y < b.y0 - slack || y > b.y1 + slack) continue;
        const d = Math.hypot(x - (b.x0 + b.x1) / 2, y - (b.y0 + b.y1) / 2) - a.z * 20;
        if (d < bestD) {
          bestD = d;
          best = a;
        }
      }
      return best;
    }

    /** 頭部上方的錨點（心情圖示與名牌共用） */
    anchor(a, out) {
      const hx = a.tilt < -0.6 ? 0 : (a.head.x + 4) * a.s;
      out.x = a.sx + hx;
      out.y = a.tilt < -0.6 ? a.box.y0 : a.sy - a.elev + (a.head.y - (a.species === 'elephant' ? 34 : a.maned ? 30 : 22) * (a.A.headScale || 1)) * a.s;
      return out;
    }

    drawMoods(ctx) {
      if (!this.showMoods) return;
      const { view } = this;
      const small = view.cssH < 340;
      const r = Math.max(8.6, (small ? 7 : 8) / view.scale); // 圖示在螢幕上不小於可辨識的尺寸
      for (const a of this.animals) {
        if (a.bubble < 0.03 || a.mood === 'calm' || a === this.focus || !a.visible) continue;
        if (small && a !== a.herd.members[0]) continue; // 小尺寸預覽每群只標一個，畫面才不會被圖示蓋滿
        const icon = PATHS[a.mood];
        const p = this.anchor(a, this.tip);
        const pop = a.bubble;
        ctx.save();
        ctx.globalAlpha = pop;
        ctx.translate(p.x, p.y - r * 1.25 - (1 - pop) * -5);
        ctx.scale(r / 10, r / 10);
        ctx.fillStyle = a.mood === 'scared' ? '#d2492a' : '#fff4dc';
        ctx.beginPath();
        ctx.arc(0, 0, 10, 0, TAU);
        ctx.moveTo(4.2, 8);
        ctx.lineTo(0, 14.4);
        ctx.lineTo(-4.2, 8);
        ctx.fill();
        ctx.translate(-8, -8);
        ctx.strokeStyle = ctx.fillStyle = a.mood === 'scared' ? '#fff4dc' : '#3b2413';
        ctx.lineWidth = 1.7;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (icon.fill) ctx.fill(icon.d);
        else ctx.stroke(icon.d);
        ctx.restore();
      }
    }

    /** 圖鑑式名牌：通名、學名、當下行為與心情 */
    drawLabel(ctx) {
      const a = this.focus;
      if (!a || !a.visible) return;
      const { view } = this;
      const u = 1 / view.scale;
      const p = this.anchor(a, this.tip);
      const small = view.cssH < 340;
      const f1 = (small ? 11 : 14) * u;
      const f2 = (small ? 10 : 12) * u;
      const title = `${a.label.zh}　${a.name}`;
      const line = `${STATES[a.state] || ''}・${MOODS[a.mood]}`;
      ctx.save();
      ctx.textBaseline = 'alphabetic';
      ctx.font = `600 ${f1}px "PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif`;
      const w1 = ctx.measureText(title).width;
      ctx.font = `italic ${f2}px "Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif`;
      const w2 = small ? 0 : ctx.measureText(a.label.latin).width;
      ctx.font = `${f2}px "PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif`;
      const w3 = ctx.measureText(line).width;
      const pad = 9 * u;
      const w = Math.max(w1, w2, w3) + pad * 2;
      const rows = small ? 2 : 3;
      const h = f1 + f2 * (rows - 1) + pad * 1.5 + (rows - 1) * 5 * u;
      const x = clamp(p.x - w / 2, 6 * u, view.W - w - 6 * u);
      const y = Math.max(6 * u, p.y - h - 12 * u);
      ctx.fillStyle = 'rgba(28,17,9,.86)';
      ctx.beginPath();
      const r = 5 * u;
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.fill();
      ctx.beginPath();
      const tx = clamp(p.x, x + 12 * u, x + w - 12 * u);
      ctx.moveTo(tx - 6 * u, y + h - 0.5 * u);
      ctx.lineTo(tx, y + h + 7 * u);
      ctx.lineTo(tx + 6 * u, y + h - 0.5 * u);
      ctx.fill();
      let ty = y + pad * 0.75 + f1 * 0.92;
      ctx.fillStyle = '#fff1d6';
      ctx.font = `600 ${f1}px "PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif`;
      ctx.fillText(title, x + pad, ty);
      if (!small) {
        ty += f2 + 5 * u;
        ctx.fillStyle = '#d9b27c';
        ctx.font = `italic ${f2}px "Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif`;
        ctx.fillText(a.label.latin, x + pad, ty);
      }
      ty += f2 + 5 * u;
      ctx.fillStyle = '#f0dcb8';
      ctx.font = `${f2}px "PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif`;
      ctx.fillText(line, x + pad, ty);
      ctx.restore();
    }
  }

  SV.Wildlife = Wildlife;
})();
