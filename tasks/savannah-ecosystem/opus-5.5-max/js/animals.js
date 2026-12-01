/* ==========================================================================
 * animals.js — wildlife: base Animal + Lion, Elephant, Leopard, Giraffe,
 *              group coordinators (Pride, Herd) and mood bubbles.
 *
 * Every animal is a small finite-state machine (`state` + `stateTime`):
 *
 *   think(dt)  → species brain: picks a state, sets targetSpeed / targetZ /
 *                pose targets (never touches position directly)
 *   update(dt) → shared physics: smooth acceleration, depth steering,
 *                tornado flight override, wrap-around (exit right → enter
 *                left), gait phase, moods
 *   draw(ctx)  → procedural vector art in a local, facing-right frame
 *
 * Weather and season act ONLY through `world.mods[species]` (speed, rest,
 * cohesion, play, drink, climb …), so a weather/season switch changes
 * behaviour smoothly — animals are never stopped or re-positioned by it.
 * ========================================================================== */
(function () {
  'use strict';

  const SV = window.SV;
  const { TAU, clamp, lerp, damp, approach, rand, chance, perSecond, wrapDelta } = SV.math;
  const { mix, rgb } = SV.color;

  /* ------------------------------------------------------------ species */
  // box = [back extent, front extent, height] in local units (hazard box for lightning)
  // head = [x, y] anchor of the mood bubble in local units
  const SPECIES = {
    lion: { walk: 30, flee: 82, stride: 54, band: [0.5, 0.74], accel: 2.2, scale: 1, box: [92, 68, 86], head: [44, 76] },
    elephant: { walk: 24, flee: 56, stride: 84, band: [0.28, 0.38], accel: 1.1, scale: 1.15, box: [88, 118, 152], head: [74, 134] },
    leopard: { walk: 44, flee: 150, stride: 58, band: [0.46, 0.9], accel: 3.2, scale: 1, box: [82, 62, 60], head: [36, 56] },
    giraffe: { walk: 15, flee: 46, stride: 66, band: [0.03, 0.12], accel: 1.2, scale: 1, box: [42, 64, 162], head: [44, 160] },
  };
  SV.SPECIES = SPECIES;

  /**
   * Weather → behaviour multipliers per species. Missing keys default to 1.
   * Combined in World.computeMods():  mod = weatherBlend(k) × seasonBlend(k)
   */
  SV.SPECIES_WEATHER_MODS = {
    lion: {
      sunny: { speed: 0.9, rest: 1.6, cohesion: 1.0, activity: 0.9, play: 1.1 },
      rain: { speed: 1.08, rest: 0.6, cohesion: 1.2, activity: 1.15, play: 0.6 },
      heavyRain: { speed: 0.76, rest: 0.45, cohesion: 1.75, activity: 0.6, play: 0.15 },
      snow: { speed: 0.62, rest: 0.7, cohesion: 2.0, activity: 0.5, play: 0.5 },
      thunderstorm: { speed: 1.28, rest: 0.05, cohesion: 1.85, activity: 1.5, play: 0 },
      tornado: { speed: 1.2, rest: 0, cohesion: 1.5, activity: 1.2, play: 0 },
    },
    elephant: {
      sunny: { speed: 0.95, drink: 1.5, trumpet: 0.8, spray: 1.8, cohesion: 1.0 },
      rain: { speed: 1.06, drink: 0.5, trumpet: 1.8, spray: 0.3, cohesion: 0.95 },
      heavyRain: { speed: 0.8, drink: 0.2, trumpet: 0.7, spray: 0, cohesion: 1.55 },
      snow: { speed: 0.66, drink: 0.25, trumpet: 0.5, spray: 0, cohesion: 1.95 },
      thunderstorm: { speed: 1.2, drink: 0.05, trumpet: 2.4, spray: 0, cohesion: 1.95 },
      tornado: { speed: 1.25, drink: 0, trumpet: 1.6, spray: 0, cohesion: 1.6 },
    },
    leopard: {
      sunny: { speed: 1.0, climb: 1.8, stalk: 1.0, sprint: 1.0 },
      rain: { speed: 1.1, climb: 0.45, stalk: 1.5, sprint: 1.25 },
      heavyRain: { speed: 0.82, climb: 0.15, stalk: 0.6, sprint: 0.6 },
      snow: { speed: 0.72, climb: 0.6, stalk: 0.8, sprint: 0.7 },
      thunderstorm: { speed: 1.2, climb: 0, stalk: 0.5, sprint: 1.5 },
      tornado: { speed: 1.3, climb: 0, stalk: 0.3, sprint: 1.3 },
    },
    giraffe: {
      sunny: { speed: 1 }, rain: { speed: 1.05 }, heavyRain: { speed: 0.8 },
      snow: { speed: 0.6 }, thunderstorm: { speed: 1.2 }, tornado: { speed: 1.2 },
    },
  };
  SV.MOD_KEYS = ['speed', 'rest', 'cohesion', 'activity', 'play', 'drink', 'trumpet', 'spray', 'climb', 'stalk', 'sprint'];

  const STATE_NAMES = {
    walk: 'Walking', lie: 'Resting', rise: 'Getting up', roar: 'Roaring', play: 'Playing', shake: 'Shaking off rain',
    toWater: 'Heading to water', drink: 'Drinking', spray: 'Showering', dust: 'Dust-bathing', idle: 'Waiting for herd',
    trumpet: 'Trumpeting', prowl: 'Prowling', stalk: 'Stalking', sprint: 'Sprinting', toTree: 'Heading to a tree',
    climb: 'Climbing', perch: 'Lounging on a branch', descend: 'Climbing down', shelter: 'Sheltering', browse: 'Browsing',
  };
  const MOOD_NAMES = {
    calm: 'Calm', happy: 'Happy', sleepy: 'Sleepy', thirsty: 'Thirsty', alert: 'Alert', scared: 'Scared', cold: 'Cold',
    wet: 'Soaked', hunting: 'Hunting', playful: 'Playful', proud: 'Proud', relaxed: 'Relaxed', hot: 'Hot',
  };
  SV.STATE_NAMES = STATE_NAMES;
  SV.MOOD_NAMES = MOOD_NAMES;

  /* ------------------------------------------------------------- helpers */
  let FX = 0;
  let FY = 0;
  /**
   * Draws a 2- or 3-segment limb with round caps (angles: 0 = straight down,
   * positive = forward). Foot position is left in FX/FY (allocation free).
   */
  function limb(ctx, x, y, l1, a1, w1, l2, a2, w2, l3, a3, w3) {
    let px = x + Math.sin(a1) * l1;
    let py = y + Math.cos(a1) * l1;
    ctx.lineWidth = w1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(px, py);
    ctx.stroke();
    const qx = px + Math.sin(a2) * l2;
    const qy = py + Math.cos(a2) * l2;
    ctx.lineWidth = w2;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(qx, qy);
    ctx.stroke();
    px = qx;
    py = qy;
    if (l3) {
      const rx = px + Math.sin(a3) * l3;
      const ry = py + Math.cos(a3) * l3;
      ctx.lineWidth = w3;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(rx, ry);
      ctx.stroke();
      px = rx;
      py = ry;
    }
    FX = px;
    FY = py;
  }

  function shadow(ctx, x, y, rx, sun) {
    ctx.fillStyle = 'rgba(28,18,8,' + (0.13 + sun * 0.15).toFixed(3) + ')';
    ctx.beginPath();
    ctx.ellipse(x + sun * rx * 0.2, y + 0.5, rx, rx * 0.15 + 1, 0, 0, TAU);
    ctx.fill();
  }

  /** Feline leg angles (shared by lion & leopard): walk swing, crouch, lying. */
  const FA = [0, 0];
  const HA = [0, 0, 0];
  function felineFore(s, L, p, c) {
    let a1 = -0.12 + s * 0.5;
    let a2 = a1 - 0.05 - L * 0.95;
    a1 = lerp(a1, a1 - 0.45, c);
    a2 = lerp(a2, a2 + 0.55, c);
    FA[0] = lerp(a1, 0.95, p);
    FA[1] = lerp(a2, 1.45, p);
  }
  function felineHind(s, L, p, c) {
    const a1 = 0.45 + s * 0.45;
    const a2 = a1 - 1.15 - L * 0.45;
    const a3 = a2 + 0.85 + L * 0.35;
    HA[0] = lerp(lerp(a1, a1 + 0.35, c), 1.35, p);
    HA[1] = lerp(lerp(a2, a2 - 0.35, c), -1.45, p);
    HA[2] = lerp(lerp(a3, a3 + 0.2, c), 1.5, p);
  }

  /** Torso silhouette between hip (hx,hy) and shoulder (sx,sy). */
  function felineTorso(ctx, hx, hy, sx, sy, br, belly, back) {
    const mx = (hx + sx) / 2;
    const my = (hy + sy) / 2;
    ctx.beginPath();
    ctx.moveTo(hx - 15, hy + 1);
    ctx.bezierCurveTo(hx - 17, hy - 12, hx - 6, hy - back - 1, mx, my - back + 1 - br);
    ctx.bezierCurveTo(sx - 8, sy - back - 2, sx + 8, sy - back - 4, sx + 15, sy - 7);
    ctx.bezierCurveTo(sx + 19, sy + 2, sx + 13, sy + 13, sx + 2, sy + 14);
    ctx.bezierCurveTo(sx - 12, sy + 16 + belly, hx + 14, hy + 15 + belly, hx + 2, hy + 12);
    ctx.bezierCurveTo(hx - 9, hy + 11, hx - 16, hy + 7, hx - 15, hy + 1);
    ctx.closePath();
  }

  /* --------------------------------------------------------- mood icons */
  function drawMoodIcon(ctx, mood, x, y, s, t) {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    switch (mood) {
      case 'happy': {
        ctx.fillStyle = '#e5486a';
        ctx.beginPath();
        ctx.moveTo(x, y + s * 0.55);
        ctx.bezierCurveTo(x - s * 1.0, y - s * 0.1, x - s * 0.45, y - s * 0.85, x, y - s * 0.3);
        ctx.bezierCurveTo(x + s * 0.45, y - s * 0.85, x + s * 1.0, y - s * 0.1, x, y + s * 0.55);
        ctx.fill();
        break;
      }
      case 'sleepy': {
        ctx.fillStyle = '#4a5d8a';
        ctx.font = 'bold ' + (s * 0.95).toFixed(1) + 'px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const b = Math.sin(t * 2) * s * 0.08;
        ctx.fillText('z', x - s * 0.28, y + s * 0.15 + b);
        ctx.font = 'bold ' + (s * 0.65).toFixed(1) + 'px sans-serif';
        ctx.fillText('z', x + s * 0.35, y - s * 0.3 - b);
        break;
      }
      case 'thirsty': {
        ctx.fillStyle = '#2f8fd8';
        ctx.beginPath();
        ctx.moveTo(x, y - s * 0.72);
        ctx.bezierCurveTo(x + s * 0.2, y - s * 0.35, x + s * 0.55, y, x + s * 0.5, y + s * 0.25);
        ctx.arc(x, y + s * 0.22, s * 0.5, 0.05, Math.PI - 0.05);
        ctx.bezierCurveTo(x - s * 0.55, y, x - s * 0.2, y - s * 0.35, x, y - s * 0.72);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.beginPath();
        ctx.ellipse(x - s * 0.18, y + s * 0.12, s * 0.1, s * 0.18, 0.3, 0, TAU);
        ctx.fill();
        break;
      }
      case 'alert':
      case 'scared': {
        const col = mood === 'scared' ? '#d7263d' : '#e8891c';
        ctx.fillStyle = col;
        const n = mood === 'scared' ? 2 : 1;
        for (let i = 0; i < n; i++) {
          const ox = n === 1 ? 0 : (i === 0 ? -s * 0.28 : s * 0.28);
          ctx.beginPath();
          ctx.moveTo(ox + x - s * 0.13, y - s * 0.65);
          ctx.lineTo(ox + x + s * 0.13, y - s * 0.65);
          ctx.lineTo(ox + x + s * 0.06, y + s * 0.2);
          ctx.lineTo(ox + x - s * 0.06, y + s * 0.2);
          ctx.closePath();
          ctx.fill();
          ctx.beginPath();
          ctx.arc(ox + x, y + s * 0.47, s * 0.12, 0, TAU);
          ctx.fill();
        }
        break;
      }
      case 'cold': {
        ctx.strokeStyle = '#4aa3df';
        ctx.lineWidth = s * 0.14;
        ctx.beginPath();
        for (let i = 0; i < 3; i++) {
          const a = (i / 3) * Math.PI + t * 0.4;
          const dx = Math.cos(a) * s * 0.62;
          const dy = Math.sin(a) * s * 0.62;
          ctx.moveTo(x - dx, y - dy);
          ctx.lineTo(x + dx, y + dy);
        }
        ctx.stroke();
        break;
      }
      case 'wet': {
        ctx.fillStyle = '#7f8ea3';
        ctx.beginPath();
        ctx.arc(x - s * 0.25, y - s * 0.1, s * 0.3, 0, TAU);
        ctx.arc(x + s * 0.15, y - s * 0.25, s * 0.36, 0, TAU);
        ctx.arc(x + s * 0.42, y - s * 0.02, s * 0.24, 0, TAU);
        ctx.fill();
        ctx.fillRect(x - s * 0.52, y - s * 0.08, s * 1.15, s * 0.3);
        ctx.strokeStyle = '#2f8fd8';
        ctx.lineWidth = s * 0.12;
        ctx.beginPath();
        for (let i = -1; i <= 1; i++) {
          ctx.moveTo(x + i * s * 0.3, y + s * 0.38);
          ctx.lineTo(x + i * s * 0.3 - s * 0.1, y + s * 0.7);
        }
        ctx.stroke();
        break;
      }
      case 'hunting': {
        ctx.fillStyle = '#c99a1e';
        ctx.beginPath();
        ctx.moveTo(x - s * 0.7, y);
        ctx.quadraticCurveTo(x, y - s * 0.62, x + s * 0.7, y);
        ctx.quadraticCurveTo(x, y + s * 0.62, x - s * 0.7, y);
        ctx.fill();
        ctx.fillStyle = '#1b1206';
        ctx.beginPath();
        ctx.ellipse(x, y, s * 0.1, s * 0.3, 0, 0, TAU);
        ctx.fill();
        break;
      }
      case 'playful': {
        ctx.fillStyle = '#f2b705';
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const a = -Math.PI / 2 + (i / 10) * TAU + t;
          const r = i % 2 === 0 ? s * 0.68 : s * 0.3;
          const px = x + Math.cos(a) * r;
          const py = y + Math.sin(a) * r;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'proud': {
        ctx.strokeStyle = '#b5832a';
        ctx.lineWidth = s * 0.13;
        for (let i = 0; i < 3; i++) {
          const r = s * (0.25 + i * 0.22) + ((t * 6) % 1) * s * 0.1;
          ctx.beginPath();
          ctx.arc(x - s * 0.35, y, r, -0.7, 0.7);
          ctx.stroke();
        }
        break;
      }
      case 'relaxed': {
        ctx.strokeStyle = '#3f9a52';
        ctx.lineWidth = s * 0.14;
        ctx.beginPath();
        ctx.moveTo(x - s * 0.6, y + s * 0.05);
        ctx.bezierCurveTo(x - s * 0.3, y - s * 0.45, x, y + s * 0.45, x + s * 0.3, y - s * 0.05);
        ctx.quadraticCurveTo(x + s * 0.45, y - s * 0.3, x + s * 0.62, y - s * 0.1);
        ctx.stroke();
        break;
      }
      case 'hot': {
        ctx.fillStyle = '#f08a24';
        ctx.beginPath();
        ctx.arc(x, y, s * 0.3, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = '#f08a24';
        ctx.lineWidth = s * 0.11;
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * TAU;
          ctx.moveTo(x + Math.cos(a) * s * 0.45, y + Math.sin(a) * s * 0.45);
          ctx.lineTo(x + Math.cos(a) * s * 0.66, y + Math.sin(a) * s * 0.66);
        }
        ctx.stroke();
        break;
      }
    }
  }
  SV.drawMoodIcon = drawMoodIcon;

  /* ======================================================== base Animal */
  class Animal {
    constructor(world, o) {
      this.world = world;
      this.species = o.species;
      this.spec = SPECIES[o.species];
      this.name = o.name || o.species;
      this.label = o.label || o.species;
      this.x = o.x;
      this.z = o.z;
      this.targetZ = o.z;
      this.facing = 1;
      this.speed = this.spec.walk * 0.8;
      this.targetSpeed = this.spec.walk;
      this.size = o.size || 1;
      this.phase = rand(0, TAU);
      this.state = o.state || 'walk';
      this.prevState = this.state;
      this.stateTime = rand(0, 3);
      this.group = null;
      this.memberIdx = 0;
      this.offsetX = o.offsetX || 0;
      this.offsetZ = o.offsetZ || 0;
      this.pose = 0; // 0 standing → 1 lying
      this.poseTarget = 0;
      this.crouch = 0; // 0 upright → 1 stalking crouch
      this.crouchTarget = 0;
      this.head = 0; // -1 lowered … +1 raised
      this.headTarget = 0;
      this.hop = 0;
      this.hopV = 0;
      this.startleT = 0;
      this.fleeing = false;
      this.fleeDir = 1;
      this.mood = 'calm';
      this.pendingMood = null;
      this.moodDelay = 0;
      this.moodShow = 0;
      this.seed = rand(0, 1000);
      this.wanderT = rand(0, 1000);
      this.breathT = rand(0.5, 2);
      this.blinkT = rand(1, 4);
      this.blink = 0;
      this.reactDelay = rand(0.2, 1.4);
      this.cold = 0;
      this.wade = 0;
      this.highlight = 0;
      this._box = { x0: 0, y0: 0, x1: 0, y1: 0 };
      this._palKey = -1;
      this._pal = null;
      this._moodInit = false;
    }

    get y() {
      return this.world.zToY(this.z);
    }
    /** Local → world scale: perspective × individual size × species scale. */
    get k() {
      return this.world.depthScale(this.z) * this.size * this.spec.scale;
    }
    get sx() {
      return this.world.sx(this.x, this.z);
    }
    get sortY() {
      return this.y;
    }
    get mods() {
      return this.world.mods[this.species];
    }
    isClimbing() {
      return false;
    }
    setState(s) {
      if (this.state === s) return;
      this.prevState = this.state;
      this.state = s;
      this.stateTime = 0;
      this.onEnter(s);
    }
    onEnter() {}
    onWrap() {}

    /** Leaders drift slowly in depth inside their species band. */
    wanderZ() {
      const b = this.spec.band;
      const c = (b[0] + b[1]) / 2;
      const h = (b[1] - b[0]) / 2;
      this.targetZ = c + h * 0.85 * SV.noise1(this.wanderT * 0.035 + this.seed);
    }

    /**
     * Group cohesion (followers): a P-controller on the slot error.
     *   slot      = leader.x + offsetX × spacing   (spacing shrinks with cohesion)
     *   speed     = leader speed + gain × wrap-aware slot error
     * Dry season / storms raise cohesion → the pride/herd visibly bunches up.
     */
    follow(base) {
      const L = this.followTarget || this.group.leader;
      const w = this.world;
      const spacing = clamp(1 / this.mods.cohesion, 0.42, 1.35);
      const dx = wrapDelta(L.x + this.offsetX * spacing - this.x, w.period);
      const lead = L.fleeing ? 0 : L.speed;
      this.targetSpeed = clamp(lead + dx * 0.85, 0, base * 2.4);
      this.targetZ = L.z + this.offsetZ * spacing;
    }
    moveWithGroup(base) {
      if (!this.group || this === this.group.leader) {
        this.targetSpeed = base;
        this.wanderZ();
      } else this.follow(base);
    }

    /** Pause when a tornado blocks the way ahead (they flee if it comes closer). */
    tornadoAhead() {
      const tor = this.world.weather.tornado;
      if (!tor.active || tor.strength < 0.2) return false;
      const dx = tor.x - this.x;
      return dx > 0 && dx < tor.fleeRadius * 1.9 && Math.abs(tor.z - this.z) < 0.45;
    }

    startle(strength) {
      this.startleT = 1.3 + strength;
      if (!this.isClimbing() && this.hop === 0 && this.pose < 0.5) this.hopV = 60 + 70 * strength;
    }

    update(dt) {
      const w = this.world;
      this.stateTime += dt;
      this.wanderT += dt;

      // 1) species brain
      this.think(dt);

      // 2) global override — flee from an approaching tornado
      this.checkTornado();
      if (!this.fleeing && this.tornadoAhead() && !this.isClimbing()) {
        this.targetSpeed = Math.min(this.targetSpeed, 3);
        this.headTarget = 0.7;
      }

      // 3) motion integration (speeds are in body-relative units → × depth scale)
      const accel = this.fleeing ? 3.8 : this.spec.accel;
      this.speed = damp(this.speed, this.targetSpeed, accel, dt);
      this.x += this.speed * this.facing * w.depthScale(this.z) * dt;
      const maxDz = (this.fleeing ? 0.14 : 0.045) * dt;
      this.z = approach(this.z, clamp(this.targetZ, 0.02, 0.985), maxDz);

      // 4) seamless loop: exit right → re-enter from the left (and vice-versa)
      if (this.x > w.W + w.margin) {
        this.x -= w.period;
        this.onWrap();
      } else if (this.x < -w.margin) {
        this.x += w.period;
        this.onWrap();
      }

      // 5) gait + secondary motion
      this.phase += (this.speed / (this.spec.stride * this.size)) * TAU * dt;
      if (this.phase > 1e4) this.phase -= TAU * 1000;
      this.pose = damp(this.pose, this.poseTarget, 2.6, dt);
      this.crouch = damp(this.crouch, this.crouchTarget, 4, dt);
      this.head = damp(this.head, this.headTarget, 3, dt);
      if (this.hopV !== 0 || this.hop > 0) {
        this.hopV -= 900 * dt;
        this.hop += this.hopV * dt;
        if (this.hop <= 0) {
          this.hop = 0;
          this.hopV = 0;
        }
      }
      if (this.startleT > 0) this.startleT -= dt;
      this.blinkT -= dt;
      if (this.blinkT <= 0) {
        this.blink = 0.14;
        this.blinkT = rand(2.5, 6);
      }
      if (this.blink > 0) this.blink -= dt;

      // 6) weather side effects: cold breath + shiver
      this.cold = damp(this.cold, w.weather.params.cold, 1, dt);
      if (this.cold > 0.4 && !this.isClimbing()) {
        this.breathT -= dt;
        if (this.breathT <= 0) {
          this.breathT = rand(1.3, 2.3);
          const k = this.k;
          const h = this.spec.head;
          w.particles.spawnBreath(this.sx + this.facing * (h[0] + 10) * k, this.y - h[1] * 0.78 * k - this.hop * k, k, this.facing);
        }
      }
      this.updateMood(dt);
    }

    checkTornado() {
      const w = this.world;
      const tor = w.weather.tornado;
      if (!tor.active || tor.strength < 0.2 || this.isClimbing()) {
        if (this.fleeing) this.endFlee();
        return;
      }
      const dx = this.x - tor.x;
      const dz = (this.z - tor.z) * w.groundH;
      const d = Math.hypot(dx, dz * 1.6);
      const R = tor.fleeRadius;
      if (!this.fleeing && d < R) {
        this.fleeing = true;
        this.onFlee();
      } else if (this.fleeing && d > R * 1.5) {
        this.endFlee();
        return;
      }
      if (this.fleeing) {
        const dir = Math.abs(dx) > 25 ? (dx >= 0 ? 1 : -1) : this.fleeDir;
        if (dir !== this.facing) this.speed *= 0.25; // turn around: lose momentum
        this.fleeDir = dir;
        this.facing = dir;
        this.targetSpeed = this.spec.flee;
        // side-step in depth, but stay near the species' own band (no lions on the horizon)
        const band = this.spec.band;
        this.targetZ = clamp(this.z + (dz >= 0 ? 0.25 : -0.25), band[0] - 0.1, band[1] + 0.1);
        this.poseTarget = 0;
        this.crouchTarget = 0.2;
        this.headTarget = 0.3;
      }
    }
    onFlee() {
      if (this.state !== 'walk' && this.state !== 'prowl') this.setState(this.species === 'leopard' ? 'prowl' : 'walk');
    }
    endFlee() {
      this.fleeing = false;
      if (this.facing !== 1) this.speed *= 0.2;
      this.facing = 1;
    }

    /* ------------------------------------------------------------ mood */
    moodFor() {
      return null;
    }
    ambientMood() {
      const w = this.world;
      const wx = w.weather.current;
      if (wx === 'snow') return 'cold';
      if (wx === 'thunderstorm' || wx === 'tornado') return 'alert';
      if (wx === 'heavyRain') return 'wet';
      if (wx === 'rain') return w.season.blend > 0.5 ? 'happy' : 'wet';
      if (w.season.blend > 0.5) return 'happy';
      return w.weather.params.sun > 0.6 ? 'hot' : 'calm';
    }
    computeMood() {
      if (this.fleeing) return 'scared';
      if (this.startleT > 0) return 'alert';
      return this.moodFor() || this.ambientMood();
    }
    updateMood(dt) {
      const m = this.computeMood();
      if (!this._moodInit) {
        this.mood = m;
        this._moodInit = true;
      }
      // staggered reaction so a weather switch doesn't pop ten bubbles at once
      if (m !== this.mood) {
        if (this.pendingMood !== m) {
          this.pendingMood = m;
          this.moodDelay = m === 'scared' || m === 'alert' ? 0 : rand(0.2, 1.8);
        }
        this.moodDelay -= dt;
        if (this.moodDelay <= 0) {
          this.mood = m;
          this.pendingMood = null;
          this.moodShow = 3.6;
        }
      } else this.pendingMood = null;
      if (this.moodShow > 0) this.moodShow -= dt;
    }
    /** Bubble opacity: transient after a change, persistent for strong moods. */
    moodAlpha(forceAll) {
      if (this.mood === 'calm') return 0;
      if (this.mood === 'sleepy' && this.state === 'lie') return 0.9;
      if (forceAll) return 0.92;
      return this.moodShow > 0 ? Math.min(1, this.moodShow * 1.4, (3.6 - this.moodShow) * 6) : 0;
    }
    bubbleAnchor(out) {
      const k = this.k;
      const h = this.spec.head;
      out.x = this.sx + this.facing * h[0] * k;
      out.y = this.y - (h[1] + this.hop) * k - 6 * k;
      return out;
    }
    describe() {
      const st = this.fleeing ? 'Fleeing the tornado' : STATE_NAMES[this.state] || this.state;
      return this.label + ' · ' + st + ' · ' + (MOOD_NAMES[this.mood] || this.mood);
    }

    /** Screen-space AABB of the creature (lightning hazard + picking). */
    getBounds(out) {
      const k = this.k;
      const e = this.spec.box;
      const x = this.sx;
      const y = this.y - this.hop * k;
      if (this.facing > 0) {
        out.x0 = x - e[0] * k;
        out.x1 = x + e[1] * k;
      } else {
        out.x0 = x - e[1] * k;
        out.x1 = x + e[0] * k;
      }
      out.y0 = y - e[2] * k;
      out.y1 = this.y + 3 * k;
      return out;
    }
    /** Screen-space speed used to sweep the hazard box over a bolt's lifetime. */
    get screenSpeed() {
      return Math.abs(this.speed) * this.world.depthScale(this.z);
    }

    /** Palette cache: haze/wetness blended colours are recomputed only when they change. */
    palette(base, extraKey) {
      const w = this.world;
      const P = w.weather.params;
      const fog = clamp(P.fog * 0.4 + (1 - this.z) * 0.14, 0, 0.6);
      const wet = w.weather.wetness;
      const key = Math.round(fog * 40) * 1e6 + Math.round(wet * 20) * 1e4 + Math.round((P.skyHor[0] + P.skyHor[1] + P.skyHor[2]) / 6) * 10 + (extraKey || 0);
      if (key === this._palKey && this._pal) return this._pal;
      this._palKey = key;
      const out = this._pal || {};
      const tmp = [0, 0, 0];
      for (const name in base) {
        const c = base[name];
        if (!Array.isArray(c)) continue;
        mix(c, [c[0] * 0.72, c[1] * 0.7, c[2] * 0.68], wet * 0.3, tmp); // wet fur/skin darkens
        mix(tmp, P.skyHor, fog, tmp);
        out[name] = rgb(tmp);
      }
      this._pal = out;
      return out;
    }

    drawSnowOnBack(ctx, x0, y0, cx, cy, x1, y1) {
      const s = this.world.weather.snowCover;
      if (s < 0.15 || this.state === 'sprint') return;
      ctx.strokeStyle = 'rgba(250,252,255,' + Math.min(0.9, (s - 0.15) * 1.4).toFixed(3) + ')';
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(cx, cy, x1, y1);
      ctx.stroke();
    }
  }

  /* ================================================================ LION */
  const MANE_LAYERS = [
    [19.5, 0],
    [15.5, 1.3],
    [11, 2.1],
  ];
  const LION_PAL = {
    male: { body: [196, 140, 66], light: [230, 190, 124], dark: [150, 100, 44], mane1: [86, 42, 20], mane2: [146, 80, 32], mane3: [196, 132, 62], nose: [70, 40, 32], eye: [44, 28, 14] },
    female: { body: [204, 158, 90], light: [236, 204, 146], dark: [160, 114, 58], nose: [86, 52, 42], eye: [44, 28, 14] },
    cub: { body: [212, 172, 108], light: [240, 216, 166], dark: [170, 128, 72], spot: [168, 122, 72], nose: [96, 62, 52], eye: [44, 28, 14] },
  };

  class Lion extends Animal {
    constructor(world, o) {
      super(world, Object.assign({ species: 'lion' }, o));
      this.male = !!o.male;
      this.cub = !!o.cub;
      this.base = this.male ? LION_PAL.male : this.cub ? LION_PAL.cub : LION_PAL.female;
      this.roarOpen = 0;
      this.shakeAmt = 0;
      this.tailPh = rand(0, TAU);
      this.playDur = 3;
    }
    onEnter(s) {
      if (s === 'play') this.playDur = rand(2.5, 4.5);
      if (s === 'lie') this.reactDelay = rand(0.2, 1.4);
    }
    think(dt) {
      const w = this.world;
      const g = this.group;
      const m = this.mods;
      const huddle = m.cohesion > 1.45; // heavy rain / snow / storms → close ranks, heads low
      const base = this.spec.walk * m.speed;
      this.roarOpen = damp(this.roarOpen, this.state === 'roar' && this.stateTime > 0.5 && this.stateTime < 2.1 ? 1 : 0, 8, dt);
      this.shakeAmt = damp(this.shakeAmt, this.state === 'shake' ? 1 : 0, 12, dt);
      switch (this.state) {
        case 'walk':
          this.poseTarget = 0;
          this.crouchTarget = 0;
          this.headTarget = huddle ? -0.45 : 0;
          this.moveWithGroup(base);
          if (g.state === 'rest' && this.stateTime > this.reactDelay) this.setState('lie');
          else if (this.male && !huddle && perSecond(0.016 * m.activity, dt)) this.setState('roar');
          else if (this.cub && perSecond(0.07 * m.play, dt)) this.setState('play');
          else if (w.weather.wetness > 0.35 && w.weather.params.rain < 0.6 && perSecond(0.03, dt)) this.setState('shake');
          break;
        case 'lie':
          this.targetSpeed = 0;
          this.poseTarget = 1;
          this.headTarget = this.stateTime > 2.5 && !this.cub ? -0.85 : 0.1;
          if (this.cub && this.stateTime > 2 && perSecond(0.12 * m.play, dt)) this.setState('play');
          else if (g.state !== 'rest' && this.stateTime > 0.6) this.setState('rise');
          break;
        case 'rise':
          this.targetSpeed = 0;
          this.poseTarget = 0;
          this.headTarget = 0;
          if (this.stateTime > 0.7 + this.reactDelay * 0.6) this.setState('walk');
          break;
        case 'roar':
          this.targetSpeed = 0;
          this.poseTarget = 0;
          this.headTarget = 0.95;
          if (this.stateTime > 2.6) this.setState('walk');
          break;
        case 'play':
          this.poseTarget = 0;
          this.headTarget = 0.3;
          this.moveWithGroup(base);
          this.targetSpeed = Math.max(0, this.targetSpeed + Math.sin(this.stateTime * 5) * 26);
          if (this.hop === 0 && perSecond(1.5, dt)) this.hopV = rand(80, 130);
          if (this.stateTime > this.playDur) this.setState(g.state === 'rest' ? 'lie' : 'walk');
          break;
        case 'shake':
          this.targetSpeed = base * 0.15;
          if (perSecond(28, dt)) {
            const k = this.k;
            w.particles.spawnSplash(this.sx + rand(-30, 30) * k, this.y - rand(35, 55) * k, this.z, 1, rand(-80, 80));
          }
          if (this.stateTime > 1.0) this.setState('walk');
          break;
        default:
          this.setState('walk');
      }
    }
    moodFor() {
      switch (this.state) {
        case 'lie':
          return this.stateTime > 2 && !this.cub ? 'sleepy' : 'relaxed';
        case 'roar':
          return 'proud';
        case 'play':
          return 'playful';
        case 'shake':
          return 'wet';
      }
      return null;
    }

    draw(ctx) {
      const w = this.world;
      const P = w.weather.params;
      const k = this.k;
      const x = this.sx;
      const y = this.y;
      const pal = this.palette(this.base);
      shadow(ctx, x, y, 44 * k * (1 + this.pose * 0.15), P.sun);
      ctx.save();
      ctx.translate(x + Math.sin(w.time * 47) * 0.35 * this.cold * k, y - this.hop * k);
      ctx.scale(k * this.facing, k);
      if (this.shakeAmt > 0.02) ctx.rotate(Math.sin(w.time * 38) * 0.06 * this.shakeAmt);

      const p = this.pose;
      const c = this.crouch;
      const walk = clamp(this.speed / this.spec.walk, 0, 2.6);
      const gallop = walk > 1.7;
      const amp = Math.min(1, walk) * (1 - p);
      const ph = this.phase;
      const bob = (gallop ? Math.sin(ph) * 3 : (Math.cos(ph * 2) * 0.5 + 0.5) * 1.4) * amp;
      const drop = p * 27 + c * 9;
      const hx = -28;
      const hy = -44 + drop - bob;
      const sx = 26;
      const sy = -45 + drop - bob + (gallop ? Math.cos(ph) * 2 : 0);
      const br = Math.sin(w.time * (p > 0.5 ? 1.6 : 2.4) + this.seed) * 0.8;
      const sAmp = gallop ? 0.85 : 1;

      ctx.lineCap = 'round';
      // --- far legs (shaded)
      ctx.strokeStyle = pal.dark;
      ctx.fillStyle = pal.dark;
      const offFarH = gallop ? Math.PI + 0.5 : Math.PI;
      const offFarF = gallop ? 0.5 : Math.PI * 1.5;
      felineHind(Math.sin(ph + offFarH) * amp * sAmp, Math.max(0, Math.cos(ph + offFarH)) * amp, p, c);
      limb(ctx, hx + 5, hy, 19, HA[0], 12, 18, HA[1], 8, 13, HA[2], 6.5);
      felineFore(Math.sin(ph + offFarF) * amp * sAmp, Math.max(0, Math.cos(ph + offFarF)) * amp, p, c);
      limb(ctx, sx - 4, sy, 18, FA[0], 11, 26, FA[1], 7.5);

      // --- tail
      const tsw = Math.sin(w.time * 1.7 + this.tailPh) * 6 * (1 - p * 0.5);
      ctx.strokeStyle = pal.body;
      ctx.lineWidth = 3.4;
      ctx.beginPath();
      ctx.moveTo(hx - 13, hy - 3);
      if (p > 0.5) {
        ctx.bezierCurveTo(hx - 30, hy + 4, hx - 44, -3, hx - 50 + tsw * 0.3, -2);
      } else {
        ctx.bezierCurveTo(hx - 30, hy + 2, hx - 36 + tsw, hy + 12, hx - 46 + tsw, hy + 22 - Math.abs(tsw) * 0.5);
      }
      ctx.stroke();
      ctx.fillStyle = this.male ? pal.mane1 : pal.dark;
      ctx.beginPath();
      if (p > 0.5) ctx.ellipse(hx - 52 + tsw * 0.3, -3, 4.5, 3, 0, 0, TAU);
      else ctx.ellipse(hx - 47 + tsw, hy + 24 - Math.abs(tsw) * 0.5, 3.2, 4.6, 0.3, 0, TAU);
      ctx.fill();

      // --- torso
      ctx.fillStyle = pal.body;
      felineTorso(ctx, hx, hy, sx, sy, br, 2 - c * 2, 15);
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = pal.light;
      ctx.beginPath();
      ctx.ellipse((hx + sx) / 2 + 2, sy + 13, 34, 8, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = pal.dark;
      ctx.globalAlpha = 0.35;
      ctx.beginPath();
      ctx.ellipse((hx + sx) / 2 - 4, (hy + sy) / 2 - 17, 38, 6, 0, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = 1;
      if (this.cub) {
        ctx.fillStyle = pal.spot;
        ctx.beginPath();
        for (let i = 0; i < 9; i++) {
          const u = i / 8;
          const px = lerp(hx - 6, sx + 4, u);
          const py = lerp(hy, sy, u) + 4 + ((i * 5) % 3) * 3;
          ctx.moveTo(px + 1.8, py);
          ctx.arc(px, py, 1.8, 0, TAU);
        }
        ctx.fill();
      }
      ctx.restore();
      this.drawSnowOnBack(ctx, hx - 12, hy - 12, (hx + sx) / 2, (hy + sy) / 2 - 20, sx + 6, sy - 15);

      // --- near legs
      ctx.strokeStyle = pal.body;
      felineHind(Math.sin(ph) * amp * sAmp, Math.max(0, Math.cos(ph)) * amp, p, c);
      limb(ctx, hx, hy, 19, HA[0], 13, 18, HA[1], 8.5, 13, HA[2], 7);
      ctx.fillStyle = pal.light;
      if (p < 0.5) {
        ctx.beginPath();
        ctx.ellipse(FX + 2, FY - 1, 5, 3, 0, 0, TAU);
        ctx.fill();
      }
      const offNF = gallop ? 0.15 : Math.PI * 0.5;
      felineFore(Math.sin(ph + offNF) * amp * sAmp, Math.max(0, Math.cos(ph + offNF)) * amp, p, c);
      limb(ctx, sx, sy, 18, FA[0], 12, 26, FA[1], 8);
      ctx.beginPath();
      ctx.ellipse(FX + 2, FY - 1, 5.2, 3.1, 0, 0, TAU);
      ctx.fill();

      // --- head (dozing lions rest the head low, just above the paws)
      const hd = this.head;
      const hcx = sx + 17 + p * 5;
      const hcy = sy - 10 - hd * 7 + p * Math.max(0, -hd) * 5;
      if (this.male) this.drawMane(ctx, hcx - 9 - p * 2, hcy + 4 - p * 5, pal, br, p);
      else {
        ctx.fillStyle = pal.body;
        ctx.beginPath();
        ctx.moveTo(sx - 2, sy - 12);
        ctx.quadraticCurveTo(hcx - 6, hcy - 9, hcx, hcy - 4);
        ctx.lineTo(hcx + 2, hcy + 7);
        ctx.quadraticCurveTo(sx + 12, sy + 8, sx + 8, sy + 10);
        ctx.closePath();
        ctx.fill();
      }
      ctx.save();
      ctx.translate(hcx, hcy);
      ctx.rotate(-hd * 0.22);
      if (this.cub) ctx.scale(1.15, 1.15);
      this.drawHead(ctx, pal);
      ctx.restore();
      ctx.restore();
    }

    /** Shaggy mane: three scalloped layers (dark outer ruff → chestnut → golden), longer on the chest. */
    drawMane(ctx, cx, cy, pal, br, lying) {
      const t = this.world.time;
      const wind = this.world.weather.windStrength;
      const layers = MANE_LAYERS;
      const chest = 0.24 * (1 - (lying || 0) * 0.8); // the chest mane is tucked when lying down
      for (let L = 0; L < 3; L++) {
        const R = layers[L][0];
        const ph = layers[L][1];
        ctx.fillStyle = L === 0 ? pal.mane1 : L === 1 ? pal.mane2 : pal.mane3;
        ctx.beginPath();
        const n = 22;
        for (let i = 0; i <= n; i++) {
          const k = i % n;
          const a = (k / n) * TAU + L * 0.12;
          const tuft = 0.86 + 0.16 * Math.abs(Math.sin(k * 2.3 + this.seed + ph));
          const sway = 0.035 * Math.sin(t * 2.1 + k * 1.1 + ph) + br * 0.004;
          const down = Math.sin(a) > 0 ? 1 + chest * Math.sin(a) : 1; // mane flows down the chest
          const back = Math.cos(a) < 0 ? 1.1 : 0.94;
          const r = R * (tuft + sway) * down * back;
          const px = cx + Math.cos(a) * r - wind * 2.4 * (1 - Math.cos(a)) * 0.5;
          const py = cy + Math.sin(a) * r * 1.04;
          if (i === 0) ctx.moveTo(px, py);
          else {
            // scalloped tuft between consecutive points (control point pushed outward)
            const am = a - (TAU / n) * 0.5;
            const rm = r * 1.17;
            ctx.quadraticCurveTo(cx + Math.cos(am) * rm - wind * 2.4 * (1 - Math.cos(am)) * 0.5, cy + Math.sin(am) * rm * 1.04, px, py);
          }
        }
        ctx.closePath();
        ctx.fill();
      }
      // a few subtle strands for texture (on the back half of the mane)
      ctx.strokeStyle = pal.mane2;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = 1.9 + i * 0.42;
        const r0 = 9 + (i % 3);
        ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
        ctx.lineTo(cx + Math.cos(a + 0.12) * (r0 + 7), cy + Math.sin(a + 0.12) * (r0 + 7));
      }
      ctx.stroke();
    }

    drawHead(ctx, pal) {
      const open = this.roarOpen;
      // ear
      ctx.fillStyle = this.male ? pal.mane2 : pal.dark;
      ctx.beginPath();
      ctx.arc(-4, -9, this.cub ? 4.4 : 3.6, 0, TAU);
      ctx.fill();
      ctx.fillStyle = pal.light;
      ctx.beginPath();
      ctx.arc(-3.6, -8.6, this.cub ? 2.2 : 1.6, 0, TAU);
      ctx.fill();
      // skull
      ctx.fillStyle = pal.body;
      ctx.beginPath();
      ctx.ellipse(0, 0, 11, 9.5, 0, 0, TAU);
      ctx.fill();
      // jaw (drops when roaring)
      if (open > 0.05) {
        ctx.fillStyle = '#4a1a12';
        ctx.beginPath();
        ctx.ellipse(10, 5 + open * 2, 6.5, 2 + open * 3.5, 0.15, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#f4efe2';
        ctx.fillRect(12, 2.6 + open, 1.4, 1.8);
        ctx.fillRect(12.4, 7.5 + open * 3, 1.3, 1.6);
      }
      ctx.fillStyle = pal.light;
      ctx.beginPath();
      ctx.ellipse(9, 2.8, 7.6, 5.4, 0, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(7, 8 + open * 4, 5.5, 2.8, 0.1, 0, TAU);
      ctx.fill();
      // nose
      ctx.fillStyle = pal.nose;
      ctx.beginPath();
      ctx.moveTo(13, -1.4);
      ctx.lineTo(17.6, -0.8);
      ctx.lineTo(16, 2.4);
      ctx.closePath();
      ctx.fill();
      // mouth line + whisker dots
      ctx.strokeStyle = pal.nose;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(15.8, 2.4);
      ctx.quadraticCurveTo(15, 5.5, 11, 5.6);
      ctx.stroke();
      // eye (closed when sleeping / blinking)
      const closed = this.blink > 0 || (this.state === 'lie' && this.stateTime > 2.5 && !this.cub);
      ctx.fillStyle = pal.eye;
      ctx.beginPath();
      if (closed) ctx.ellipse(4.5, -2.3, 2, 0.45, 0, 0, TAU);
      else ctx.ellipse(4.5, -2.6, 1.8, 1.3, -0.15, 0, TAU);
      ctx.fill();
      if (!closed) {
        ctx.fillStyle = 'rgba(255,240,200,0.8)';
        ctx.beginPath();
        ctx.arc(5.1, -3, 0.45, 0, TAU);
        ctx.fill();
      }
      // brow shading
      ctx.strokeStyle = pal.dark;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(1, -5.5);
      ctx.quadraticCurveTo(5, -6.5, 8.5, -4);
      ctx.stroke();
    }
  }

  /* ============================================================ ELEPHANT */
  const ELE_PAL = {
    body: [140, 134, 128], dark: [104, 98, 94], light: [170, 164, 156], ear: [128, 120, 116],
    earIn: [164, 132, 126], tusk: [242, 234, 214], nail: [178, 170, 156], eye: [32, 24, 20],
  };
  // trunk poses: base angle, curl per segment, stretch, head pitch
  const TRUNK = {
    hang: [1.42, -0.055, 1.0, 0],
    dip: [1.2, 0.0, 1.16, 0.25],
    mouth: [1.85, 0.24, 0.92, 0.08],
    raise: [-1.05, -0.2, 1.0, -0.2],
    spray: [-1.35, -0.17, 1.05, -0.1],
  };
  const TRUNK_N = 10;

  class Elephant extends Animal {
    constructor(world, o) {
      super(world, Object.assign({ species: 'elephant' }, o));
      this.calf = !!o.calf;
      this.mother = null;
      this.ta0 = 1.42;
      this.tcurl = -0.055;
      this.tstretch = 1;
      this.pitch = 0;
      this.trunkMode = 'hang';
      this.earPh = rand(0, TAU);
      this.earSpread = 0;
      this.drinkDone = true;
      this.spot = { x: 0, z: 0 };
      this.tailPh = rand(0, TAU);
      this.pts = new Float32Array((TRUNK_N + 1) * 2);
      this.tip = { x: 0, y: 0, a: 0 };
      this.baseKey = 0;
      this._dyn = Object.assign({}, ELE_PAL);
    }
    onEnter(s) {
      if (s === 'trumpet') this.trumpetDur = rand(2.2, 3);
    }

    /** Drinking spot around the waterhole for this herd member (west shore / near shore). */
    computeSpot() {
      const w = this.world;
      const pond = w.pond;
      const k = this.k;
      const reach = 92 * k; // feet → trunk tip when the trunk is dipped
      const ryz = pond.ry / w.groundH;
      if (this.calf && this.mother) {
        this.spot.z = this.mother.spot.z + 0.035;
        this.spot.x = this.mother.spot.x + 26 * k;
      } else if (this.memberIdx === 0) {
        this.spot.z = pond.z;
        this.spot.x = pond.x - pond.rx - reach + 14 * k;
      } else {
        this.spot.z = pond.z + ryz + 0.018;
        this.spot.x = pond.x - pond.rx * (0.42 - 0.5 * ((this.memberIdx - 1) % 2)) - reach;
      }
    }

    think(dt) {
      const w = this.world;
      const g = this.group;
      const m = this.mods;
      const base = this.spec.walk * m.speed;
      const P = w.weather.params;
      // wading depth (legs are clipped at the waterline while crossing the waterhole)
      this.wade = damp(this.wade, w.pond.depthAt(this.x, this.y), 3, dt);
      let mode = 'hang';
      switch (this.state) {
        case 'walk':
          this.headTarget = 0;
          this.moveWithGroup(base);
          if (this.calf && this.mother && this.mother.state !== 'walk' && this.mother.state !== 'trumpet') {
            this.targetSpeed = Math.min(this.targetSpeed, Math.max(0, wrapDelta(this.mother.x - 10 - this.x, w.period)));
          }
          if (g.state === 'drink' && !this.drinkDone) {
            this.computeSpot();
            this.setState('toWater');
          } else if (perSecond(0.011 * m.trumpet * (w.weather.current === 'thunderstorm' ? 2 : 1), dt)) this.setState('trumpet');
          else if (w.season.blend < 0.4 && w.weather.current === 'sunny' && !this.calf && perSecond(0.009 * m.spray, dt)) this.setState('dust');
          break;
        case 'toWater': {
          this.computeSpot();
          const dx = this.spot.x - this.x;
          this.targetZ = this.spot.z;
          if (dx > 2) this.targetSpeed = clamp(dx * 0.6, 5, base * 1.4);
          else {
            this.targetSpeed = 0;
            if (Math.abs(this.z - this.spot.z) < 0.03) this.setState('drink');
          }
          if (dx < -40) this.setState('drink'); // already beyond the spot: drink where standing
          if (g.state !== 'drink') this.setState('walk');
          break;
        }
        case 'drink':
          this.targetSpeed = 0;
          mode = this.stateTime % 2.9 < 1.6 ? 'dip' : 'mouth';
          if (this.stateTime > 8.6 || g.state !== 'drink') {
            this.drinkDone = true;
            this.setState(P.sun > 0.5 && !this.calf && chance(clamp(0.6 * m.spray, 0, 0.95)) ? 'spray' : 'idle');
          }
          break;
        case 'spray':
          this.targetSpeed = 0;
          mode = this.stateTime < 0.9 ? 'dip' : 'spray';
          if (this.stateTime > 1.1 && this.stateTime < 3.8 && perSecond(45, dt)) this.emitFromTip(true);
          if (this.stateTime > 4.4) this.setState('idle');
          break;
        case 'dust':
          this.targetSpeed = 0;
          mode = this.stateTime < 1.1 ? 'dip' : 'spray';
          if (this.stateTime > 1.2 && this.stateTime < 3.2 && perSecond(16, dt)) this.emitFromTip(false);
          if (this.stateTime > 3.8) this.setState('walk');
          break;
        case 'idle':
          this.targetSpeed = 0;
          if (g.state !== 'drink') this.setState('walk');
          else if (perSecond(0.05 * m.trumpet, dt)) this.setState('trumpet');
          break;
        case 'trumpet':
          this.targetSpeed = this.prevState === 'walk' ? base * 0.25 : 0;
          mode = 'raise';
          this.headTarget = 0.4;
          if (this.stateTime > this.trumpetDur) this.setState(this.prevState === 'idle' && g.state === 'drink' ? 'idle' : 'walk');
          break;
        default:
          this.setState('walk');
      }
      if (this.fleeing) mode = 'raise';
      this.trunkMode = mode;
      const tp = TRUNK[mode];
      const sway = mode === 'hang' ? Math.sin(w.time * 1.3 + this.seed) * 0.07 + Math.sin(this.phase) * 0.06 * clamp(this.speed / this.spec.walk, 0, 1) : 0;
      this.ta0 = damp(this.ta0, tp[0] + sway, 3.2, dt);
      this.tcurl = damp(this.tcurl, tp[1], 3.2, dt);
      this.tstretch = damp(this.tstretch, tp[2], 3, dt);
      this.pitch = damp(this.pitch, tp[3], 2.6, dt);
      // ears: fan faster when hot, spread when alarmed/trumpeting
      const hot = P.sun * (1 - w.season.blend * 0.6);
      this.earPh += dt * (1.2 + hot * 2.6 - this.cold * 0.6);
      this.earSpread = damp(this.earSpread, mode === 'raise' || this.startleT > 0 ? 1 : 0, 4, dt);
    }

    emitFromTip(water) {
      const w = this.world;
      const t = this.tip;
      const dir = this.facing;
      if (water) {
        const sp = rand(110, 190);
        const a = t.a + rand(-0.25, 0.25);
        w.particles.spawnDrop(t.x, t.y, Math.cos(a) * sp * dir, Math.sin(a) * sp - 40, this.y + rand(-4, 4), this.z);
      } else {
        const k = this.k;
        w.particles.spawnDust(t.x - dir * rand(0, 40) * k, t.y + rand(-6, 10) * k, this.z, rand(6, 12) * k, -dir * rand(10, 30), -rand(8, 22), rand(1.2, 2.2), 0.4);
      }
    }

    moodFor() {
      switch (this.state) {
        case 'toWater':
        case 'drink':
          return 'thirsty';
        case 'spray':
          return 'happy';
        case 'dust':
          return 'hot';
        case 'trumpet': {
          const wx = this.world.weather.current;
          return wx === 'thunderstorm' || wx === 'tornado' ? 'alert' : 'happy';
        }
      }
      return null;
    }

    getBounds(out) {
      super.getBounds(out);
      return out;
    }

    draw(ctx) {
      const w = this.world;
      const P = w.weather.params;
      const k = this.k;
      const x = this.sx;
      const y = this.y;
      // dry-season red dust coating on the skin
      const dust = (1 - w.season.blend) * 0.24;
      const dyn = this._dyn;
      const dk = Math.round(dust * 30);
      if (dk !== this.baseKey) {
        this.baseKey = dk;
        for (const n of ['body', 'dark', 'light', 'ear']) dyn[n] = mix(ELE_PAL[n], [164, 126, 92], dust * (n === 'light' ? 0.8 : 1), [0, 0, 0]);
      }
      const pal = this.palette(dyn, dk);
      const imm = this.wade * 16;

      shadow(ctx, x, y, 62 * k, P.sun * (1 - this.wade));
      ctx.save();
      ctx.translate(x, y - this.hop * k);
      ctx.scale(k * this.facing, k);
      if (imm > 0.6) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(-160, -320, 340, 320 - imm);
        ctx.clip();
      }
      const walk = clamp(this.speed / this.spec.walk, 0, 2.4);
      const amp = Math.min(1, walk);
      const ph = this.phase;
      const bob = (Math.cos(ph * 2) * 0.5 + 0.5) * 1.6 * amp;
      ctx.lineCap = 'round';

      // far legs
      ctx.strokeStyle = pal.dark;
      this.leg(ctx, -32, -62 - bob, ph + Math.PI, amp, true, 20);
      this.leg(ctx, 40, -66 - bob, ph + Math.PI * 1.5, amp, false, 20);
      // tail
      const tsw = Math.sin(w.time * 1.4 + this.tailPh) * 5;
      ctx.strokeStyle = pal.dark;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-70, -88 - bob);
      ctx.quadraticCurveTo(-79, -72, -78 + tsw, -54);
      ctx.stroke();
      ctx.fillStyle = pal.dark;
      ctx.beginPath();
      ctx.ellipse(-78 + tsw, -51, 2.2, 4, 0.2, 0, TAU);
      ctx.fill();

      // body
      ctx.save();
      ctx.translate(0, -bob);
      // rounded rump → saddle dip → high shoulders → deep chest → sagging belly
      ctx.fillStyle = pal.body;
      ctx.beginPath();
      ctx.moveTo(-70, -60);
      ctx.bezierCurveTo(-84, -80, -80, -108, -56, -112);
      ctx.bezierCurveTo(-36, -115, -18, -101, 4, -106);
      ctx.bezierCurveTo(24, -119, 48, -121, 62, -106);
      ctx.bezierCurveTo(72, -94, 70, -72, 58, -58);
      ctx.bezierCurveTo(44, -42, 18, -40, -8, -42);
      ctx.bezierCurveTo(-34, -42, -56, -46, -70, -60);
      ctx.closePath();
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = pal.light;
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      ctx.ellipse(-8, -108, 62, 9, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = pal.dark;
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.ellipse(-4, -44, 64, 12, 0, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = 1;
      // skin wrinkles
      ctx.strokeStyle = pal.dark;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        const wx0 = -52 + i * 7;
        ctx.moveTo(wx0, -96);
        ctx.quadraticCurveTo(wx0 - 4, -80, wx0 + 2, -64);
      }
      ctx.stroke();
      ctx.restore();
      ctx.restore();
      this.drawSnowOnBack(ctx, -60, -110 - bob, -4, -108 - bob, 52, -117 - bob);

      // near legs
      ctx.strokeStyle = pal.body;
      this.leg(ctx, -42, -62 - bob, ph, amp, true, 22);
      this.leg(ctx, 32, -66 - bob, ph + Math.PI * 0.5, amp, false, 22);

      // head (pivots at the neck for drinking / trumpeting)
      ctx.save();
      ctx.translate(56, -100 - bob);
      ctx.rotate(this.pitch - this.head * 0.05);
      ctx.translate(-56, 100);
      this.drawHead(ctx, pal);
      ctx.restore();

      if (imm > 0.6) {
        ctx.restore();
        // ripples where the legs meet the water
        ctx.strokeStyle = 'rgba(230,240,248,0.55)';
        ctx.lineWidth = 1.2;
        const rr = 1 + Math.sin(w.time * 3) * 0.08;
        ctx.beginPath();
        ctx.ellipse(-36, -imm, 20 * rr, 3.4, 0, 0, TAU);
        ctx.moveTo(36 + 20 * rr, -imm);
        ctx.ellipse(36, -imm, 20 * rr, 3.4, 0, 0, TAU);
        ctx.stroke();
      }
      ctx.restore();
    }

    /** Column-like elephant leg with a gentle amble; foot pad + toenails. */
    leg(ctx, hx, hy, ph, amp, hind, wdt) {
      const s = Math.sin(ph) * amp;
      const L = Math.max(0, Math.cos(ph)) * amp;
      let a1;
      let a2;
      if (hind) {
        a1 = 0.08 + s * 0.2;
        a2 = a1 - 0.1 + L * 0.3;
      } else {
        a1 = s * 0.22;
        a2 = a1 - L * 0.38;
      }
      limb(ctx, hx, hy, 32, a1, wdt, 32, a2, wdt * 0.86);
      const pal = this._pal;
      ctx.fillStyle = ctx.strokeStyle;
      ctx.beginPath();
      ctx.ellipse(FX, FY - 1.5, wdt * 0.55, 4, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = pal.nail;
      ctx.beginPath();
      for (let i = -1; i <= 1; i++) {
        ctx.moveTo(FX + i * 4.6 + 2.6, FY - 1.2);
        ctx.ellipse(FX + i * 4.6 + 1, FY - 1.2, 1.6, 1.1, 0, 0, TAU);
      }
      ctx.fill();
    }

    drawHead(ctx, pal) {
      const w = this.world;
      // head mass
      ctx.fillStyle = pal.body;
      ctx.beginPath();
      ctx.moveTo(48, -112);
      ctx.bezierCurveTo(60, -132, 86, -130, 92, -112);
      ctx.bezierCurveTo(96, -100, 95, -88, 88, -78);
      ctx.bezierCurveTo(80, -68, 64, -70, 54, -80);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = pal.light;
      ctx.globalAlpha = 0.4;
      ctx.beginPath();
      ctx.ellipse(76, -120, 12, 5, -0.2, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = 1;

      // trunk: chain of segments → tapered polygon
      const n = TRUNK_N;
      const pts = this.pts;
      const segL = 6.6 * this.tstretch * (this.calf ? 0.8 : 1);
      let px = 88;
      let py = -82;
      let a = this.ta0;
      pts[0] = px;
      pts[1] = py;
      for (let i = 1; i <= n; i++) {
        px += Math.cos(a) * segL;
        py += Math.sin(a) * segL;
        pts[i * 2] = px;
        pts[i * 2 + 1] = py;
        a += this.tcurl;
      }
      const k = this.k;
      // world-space tip (for water/dust emission) — includes the head pitch rotation
      {
        const ca = Math.cos(this.pitch);
        const sa = Math.sin(this.pitch);
        const lx = px - 56;
        const ly = py + 100;
        const rx = 56 + lx * ca - ly * sa;
        const ry = -100 + lx * sa + ly * ca;
        this.tip.x = this.sx + rx * k * this.facing;
        this.tip.y = this.y + ry * k;
        this.tip.a = a + this.pitch;
      }
      ctx.fillStyle = pal.body;
      ctx.beginPath();
      for (let i = 0; i <= n; i++) {
        const j = Math.min(i, n - 1);
        const dx = pts[(j + 1) * 2] - pts[j * 2];
        const dy = pts[(j + 1) * 2 + 1] - pts[j * 2 + 1];
        const len = Math.hypot(dx, dy) || 1;
        const wdt = lerp(8, 2.6, i / n) * (this.calf ? 0.85 : 1);
        const nx = (-dy / len) * wdt;
        const ny = (dx / len) * wdt;
        if (i === 0) ctx.moveTo(pts[0] + nx, pts[1] + ny);
        else ctx.lineTo(pts[i * 2] + nx, pts[i * 2 + 1] + ny);
      }
      for (let i = n; i >= 0; i--) {
        const j = Math.min(i, n - 1);
        const dx = pts[(j + 1) * 2] - pts[j * 2];
        const dy = pts[(j + 1) * 2 + 1] - pts[j * 2 + 1];
        const len = Math.hypot(dx, dy) || 1;
        const wdt = lerp(8, 2.6, i / n) * (this.calf ? 0.85 : 1);
        ctx.lineTo(pts[i * 2] - (-dy / len) * wdt, pts[i * 2 + 1] - (dx / len) * wdt);
      }
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.arc(pts[n * 2], pts[n * 2 + 1], 2.8, 0, TAU);
      ctx.fill();
      // trunk rings
      ctx.strokeStyle = pal.dark;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      for (let i = 2; i < n; i++) {
        const dx = pts[(i + 1) * 2] - pts[i * 2];
        const dy = pts[(i + 1) * 2 + 1] - pts[i * 2 + 1];
        const len = Math.hypot(dx, dy) || 1;
        const wdt = lerp(8, 2.6, i / n) * 0.8;
        ctx.moveTo(pts[i * 2] + (-dy / len) * wdt, pts[i * 2 + 1] + (dx / len) * wdt);
        ctx.lineTo(pts[i * 2] - (-dy / len) * wdt * 0.2, pts[i * 2 + 1] - (dx / len) * wdt * 0.2);
      }
      ctx.stroke();

      // tusks (adults only)
      if (!this.calf) {
        ctx.fillStyle = pal.tusk;
        ctx.beginPath();
        ctx.moveTo(82, -86);
        ctx.quadraticCurveTo(90, -64, 106, -70);
        ctx.quadraticCurveTo(94, -70, 87, -82);
        ctx.closePath();
        ctx.fill();
      }
      // eye + wrinkle
      ctx.fillStyle = pal.eye;
      ctx.beginPath();
      if (this.blink > 0) ctx.ellipse(77, -99, 2.4, 0.5, 0, 0, TAU);
      else ctx.ellipse(77, -99, 2.2, 1.7, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = pal.dark;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(77, -98, 4.6, -2.6, -0.6);
      ctx.stroke();

      // ear: big fanning flap (drawn over the neck)
      const flap = (Math.sin(this.earPh) * 0.5 + 0.5) * (0.5 + this.cold * -0.3);
      const spread = this.earSpread;
      ctx.save();
      ctx.translate(60, -96);
      ctx.rotate(-spread * 0.28);
      ctx.scale((1 - flap * 0.22 + spread * 0.18) * 1.14, (1 + spread * 0.08) * 1.12);
      ctx.translate(-60, 96);
      ctx.fillStyle = pal.ear;
      ctx.beginPath();
      ctx.moveTo(62, -116);
      ctx.bezierCurveTo(40, -126, 22, -114, 22, -96);
      ctx.bezierCurveTo(20, -80, 28, -64, 42, -58);
      ctx.bezierCurveTo(50, -55, 55, -64, 57, -74);
      ctx.bezierCurveTo(60, -86, 63, -100, 62, -116);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = pal.earIn;
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.moveTo(58, -110);
      ctx.bezierCurveTo(42, -116, 30, -106, 30, -94);
      ctx.bezierCurveTo(30, -82, 36, -70, 46, -66);
      ctx.bezierCurveTo(52, -72, 56, -90, 58, -110);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = pal.dark;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(40, -100);
      ctx.quadraticCurveTo(36, -86, 44, -72);
      ctx.stroke();
      ctx.restore();
      // calf: fuzzy head hair
      if (this.calf) {
        ctx.strokeStyle = pal.dark;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const hx = 62 + i * 4;
          ctx.moveTo(hx, -124 + Math.abs(i - 2.5) * 1.2);
          ctx.lineTo(hx + 1, -128 + Math.abs(i - 2.5) * 1.2 + Math.sin(w.time * 3 + i) * 0.6);
        }
        ctx.stroke();
      }
    }
  }

  /* ============================================================= LEOPARD */
  const LEO_PAL = {
    body: [212, 162, 76], light: [242, 222, 176], dark: [178, 128, 52],
    ros: [62, 40, 20], rosIn: [190, 132, 52], nose: [120, 66, 52], eye: [208, 190, 70],
  };
  const TAIL = new Float32Array(8);
  /** Rosettes on a jittered grid along the body (u: tail→shoulder, v: back→belly). */
  function genRosettes(seed) {
    const r = SV.rng.mulberry32(seed | 0);
    const out = [];
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 12; col++) {
        out.push({
          u: (col + 0.5 + (row % 2) * 0.5) / 12 + (r() - 0.5) * 0.05 - 0.04,
          v: -0.95 + row * 0.55 + (r() - 0.5) * 0.18,
          s: 0.62 + r() * 0.32 - row * 0.05,
          a: r() * TAU,
        });
      }
    }
    return out;
  }

  class Leopard extends Animal {
    constructor(world, o) {
      super(world, Object.assign({ species: 'leopard', state: 'prowl' }, o));
      this.tree = null;
      this.checkedTree = null;
      this.shelterMode = false;
      this.climbS = 0;
      this.path = new Float32Array(6);
      this.cpos = { x: 0, y: 0, dx: 0, dy: -1 };
      this.rosettes = genRosettes(this.seed * 1000);
      this.stateDur = rand(3, 6);
      this.tailPh = rand(0, TAU);
      this.lookT = 0;
    }
    isClimbing() {
      return this.state === 'climb' || this.state === 'perch' || this.state === 'descend';
    }
    get sortY() {
      return this.isClimbing() && this.tree ? this.tree.sortY + 0.05 : this.y;
    }
    onEnter(s) {
      if (s === 'stalk') this.stateDur = rand(2.5, 5.5);
      else if (s === 'sprint') this.stateDur = rand(1.1, 2.3);
      else if (s === 'perch') this.stateDur = clamp(rand(5, 10) * this.mods.climb, 4, 12);
      else if (s === 'climb' && this.tree) this.followPath(1, 0, 0); // initialise anchor before first draw
    }
    onWrap() {
      this.checkedTree = null;
    }
    releaseTree() {
      if (this.tree && this.tree.occupant === this) this.tree.occupant = null;
      this.tree = null;
    }

    /** Next climbable acacia ahead within reach (wrap-aware). */
    nextTree() {
      const w = this.world;
      let best = null;
      let bestDx = 1e9;
      for (const t of w.trees) {
        if (!t.climbable) continue;
        const dx = wrapDelta(t.x - this.x, w.period);
        if (dx < 40 || dx > 360 || Math.abs(t.z - this.z) > 0.36) continue;
        if (dx < bestDx) {
          bestDx = dx;
          best = t;
        }
      }
      return best;
    }

    /** Solitary: hang back / side-step when another leopard is just ahead. */
    separate() {
      for (const o of this.world.leopards) {
        if (o === this || o.isClimbing()) continue;
        const dx = wrapDelta(o.x - this.x, this.world.period);
        if (dx > 0 && dx < 230) {
          this.targetSpeed *= 0.55;
          if (Math.abs(o.z - this.z) < 0.28) this.targetZ = clamp(this.z + (this.z >= o.z ? 0.25 : -0.25), 0.46, 0.9);
        }
      }
    }

    think(dt) {
      const w = this.world;
      const m = this.mods;
      const wx = w.weather.current;
      const P = w.weather.params;
      const base = this.spec.walk * m.speed;
      const stormy = wx === 'thunderstorm' || wx === 'tornado';
      const shelterWanted = wx === 'heavyRain' && P.rain > 0.7;
      switch (this.state) {
        case 'prowl': {
          this.crouchTarget = 0.15;
          this.headTarget = -0.15;
          this.poseTarget = 0;
          this.targetSpeed = base;
          this.wanderZ();
          this.separate();
          const tree = this.nextTree();
          if (tree && tree !== this.checkedTree) {
            this.checkedTree = tree;
            const want = shelterWanted ? 0.85 : clamp(0.34 * m.climb, 0, 0.85);
            if (!tree.occupant && !stormy && chance(want)) {
              this.tree = tree;
              tree.occupant = this;
              this.shelterMode = shelterWanted;
              this.setState('toTree');
              break;
            }
          }
          if (perSecond(0.09 * m.stalk, dt)) this.setState('stalk');
          break;
        }
        case 'stalk':
          this.crouchTarget = 1;
          this.headTarget = -0.35;
          this.targetSpeed = 15 * m.speed;
          this.separate();
          if (this.stateTime > this.stateDur) this.setState(chance(clamp(0.65 * m.sprint, 0, 0.95)) ? 'sprint' : 'prowl');
          break;
        case 'sprint':
          this.crouchTarget = 0.25;
          this.headTarget = 0.05;
          this.targetSpeed = 170 * m.speed;
          if (this.stateTime > this.stateDur) this.setState('prowl');
          break;
        case 'toTree': {
          const t = this.tree;
          if (!t || stormy) {
            this.releaseTree();
            this.setState('prowl');
            break;
          }
          this.targetZ = t.z;
          this.crouchTarget = 0.2;
          this.headTarget = 0.2;
          const dx = wrapDelta(t.x - 6 - this.x, w.period);
          if (dx > 4) this.targetSpeed = clamp(dx * 1.3, 14, base * 1.4);
          else {
            this.targetSpeed = 0;
            if (Math.abs(this.z - t.z) < 0.02) {
              if (this.shelterMode) this.setState('shelter');
              else {
                this.climbS = 0;
                this.setState('climb');
              }
            }
          }
          if (dx < -50) {
            this.releaseTree();
            this.setState('prowl');
          }
          break;
        }
        case 'shelter':
          this.targetSpeed = 0;
          this.crouchTarget = 1;
          this.poseTarget = 0.6;
          this.headTarget = -0.1;
          if (!shelterWanted || this.stateTime > 25) {
            this.releaseTree();
            this.poseTarget = 0;
            this.setState('prowl');
          }
          break;
        case 'climb':
        case 'perch':
        case 'descend':
          break; // handled in update()
        default:
          this.setState('prowl');
      }
    }

    /** Position along the climb path (trunk base → fork → perch). */
    followPath(dir, speed, dt) {
      const p = this.tree.climbPath(this.path);
      const L1 = Math.hypot(p[2] - p[0], p[3] - p[1]);
      const L2 = Math.hypot(p[4] - p[2], p[5] - p[3]);
      const total = L1 + L2;
      this.climbS = clamp(this.climbS + dir * speed * dt, 0, total);
      const s = this.climbS;
      let x;
      let y;
      let dx;
      let dy;
      if (s <= L1) {
        const u = s / L1;
        x = lerp(p[0], p[2], u);
        y = lerp(p[1], p[3], u);
        dx = p[2] - p[0];
        dy = p[3] - p[1];
      } else {
        const u = (s - L1) / L2;
        x = lerp(p[2], p[4], u);
        y = lerp(p[3], p[5], u);
        dx = p[4] - p[2];
        dy = p[5] - p[3];
      }
      const len = Math.hypot(dx, dy) || 1;
      this.cpos.x = x;
      this.cpos.y = y;
      this.cpos.dx = (dx / len) * dir;
      this.cpos.dy = (dy / len) * dir;
      return dir > 0 ? s >= total - 0.01 : s <= 0.01;
    }

    update(dt) {
      if (!this.isClimbing()) {
        super.update(dt);
        return;
      }
      const w = this.world;
      const t = this.tree;
      if (!t) {
        this.setState('prowl');
        return;
      }
      this.stateTime += dt;
      this.wanderT += dt;
      this.x = t.x;
      this.z = t.z;
      this.targetZ = t.z;
      this.speed = 0;
      this.targetSpeed = 0;
      const k = this.k;
      const stormy = w.weather.current === 'thunderstorm' || w.weather.current === 'tornado';
      if (this.state === 'climb') {
        this.crouch = damp(this.crouch, 0.5, 4, dt);
        this.pose = damp(this.pose, 0, 4, dt);
        this.phase += (28 / 30) * TAU * dt * 1.2;
        if (this.followPath(1, 42 * k, dt)) this.setState(stormy ? 'descend' : 'perch');
      } else if (this.state === 'perch') {
        this.followPath(1, 0, dt);
        this.pose = damp(this.pose, 1, 2, dt);
        this.crouch = damp(this.crouch, 0, 2, dt);
        this.lookT += dt;
        this.headTarget = Math.sin(this.lookT * 0.4 + this.seed) > 0.3 ? -0.6 : 0.1;
        this.head = damp(this.head, this.headTarget, 2, dt);
        if (this.stateTime > this.stateDur || stormy) this.setState('descend');
      } else if (this.state === 'descend') {
        this.pose = damp(this.pose, 0, 5, dt);
        this.crouch = damp(this.crouch, 0.6, 4, dt);
        this.phase += TAU * dt * 1.3;
        if (this.followPath(-1, (stormy ? 58 : 46) * k, dt)) {
          this.x = t.x + 8;
          this.releaseTree();
          this.facing = 1;
          this.speed = 10;
          this.setState('prowl');
        }
      }
      if (this.startleT > 0) this.startleT -= dt;
      this.blinkT -= dt;
      if (this.blinkT <= 0) {
        this.blink = 0.14;
        this.blinkT = rand(2.5, 6);
      }
      if (this.blink > 0) this.blink -= dt;
      this.updateMood(dt);
    }

    moodFor() {
      switch (this.state) {
        case 'stalk':
        case 'sprint':
          return 'hunting';
        case 'perch':
          return this.stateTime > 3 ? 'sleepy' : 'relaxed';
        case 'climb':
        case 'toTree':
          return 'relaxed';
        case 'shelter':
          return 'wet';
      }
      return null;
    }
    moodAlpha(forceAll) {
      if (this.mood === 'sleepy' && this.state === 'perch') return 0.9;
      return super.moodAlpha(forceAll);
    }

    /** Screen anchor (sx, y) of the creature: tree path while climbing, ground otherwise. */
    anchor() {
      if (this.isClimbing() && this.tree) return [this.world.sx(this.cpos.x, this.tree.z), this.cpos.y];
      return [this.sx, this.y];
    }
    getBounds(out) {
      if (this.isClimbing() && this.tree) {
        const k = this.k;
        const sx = this.world.sx(this.cpos.x, this.tree.z);
        out.x0 = sx - 62 * k;
        out.x1 = sx + 62 * k;
        out.y0 = this.cpos.y - 62 * k;
        out.y1 = this.cpos.y + 52 * k;
        return out;
      }
      return super.getBounds(out);
    }
    bubbleAnchor(out) {
      if (this.isClimbing() && this.tree) {
        const k = this.k;
        out.x = this.world.sx(this.cpos.x, this.tree.z);
        out.y = this.cpos.y - 62 * k;
        return out;
      }
      return super.bubbleAnchor(out);
    }

    draw(ctx) {
      const w = this.world;
      const P = w.weather.params;
      const k = this.k;
      const pal = this.palette(LEO_PAL);
      const climbing = this.isClimbing() && this.tree;
      ctx.save();
      if (climbing) {
        const sx = w.sx(this.cpos.x, this.tree.z);
        const sy = this.cpos.y;
        if (this.state === 'perch') {
          ctx.translate(sx - 10 * k, sy - 1.5 * k);
          ctx.scale(k, k);
          this.drawBody(ctx, pal, 'perch');
        } else {
          const dx = this.cpos.dx;
          const dy = this.cpos.dy;
          const f = Math.abs(dx) > 0.25 ? (dx >= 0 ? 1 : -1) : 1;
          ctx.translate(sx, sy);
          ctx.scale(k * f, k);
          ctx.rotate(Math.atan2(dy, dx * f));
          ctx.translate(0, 14); // body centre rides on the trunk line
          this.drawBody(ctx, pal, 'climb');
        }
      } else {
        const x = this.sx;
        const y = this.y;
        shadow(ctx, x, y, 38 * k, P.sun);
        ctx.translate(x + Math.sin(w.time * 47) * 0.35 * this.cold * k, y - this.hop * k);
        ctx.scale(k * this.facing, k);
        this.drawBody(ctx, pal, 'ground');
      }
      ctx.restore();
    }

    drawBody(ctx, pal, mode) {
      const w = this.world;
      const perch = mode === 'perch';
      const p = perch ? 1 : this.pose;
      const c = this.crouch;
      const walk = mode === 'climb' ? 1 : clamp(this.speed / this.spec.walk, 0, 4.2);
      const gallop = walk > 1.8;
      const amp = Math.min(1, walk) * (1 - p);
      const ph = this.phase;
      const flex = gallop ? Math.cos(ph) : 0;
      const bob = gallop ? Math.sin(ph) * 3.2 : (Math.cos(ph * 2) * 0.5 + 0.5) * 1.1 * amp;
      const drop = perch ? 21 : p * 20 + c * 7;
      const hx = -27 - flex * 4;
      const hy = -33 + drop - bob;
      const sx = 25 + flex * 4;
      const sy = -34 + drop - bob + (gallop ? Math.cos(ph) * 1.5 : 0);
      const br = Math.sin(w.time * 2.2 + this.seed) * 0.6;
      const sAmp = gallop ? 1.6 : 1;

      ctx.lineCap = 'round';
      // far legs
      ctx.strokeStyle = pal.dark;
      if (perch) {
        const sw = Math.sin(w.time * 1.3 + this.seed) * 0.08;
        limb(ctx, sx - 4, sy + 6, 14, -0.05 + sw, 6.5, 16, 0.05 + sw, 5);
      } else {
        const offFH = gallop ? Math.PI + 0.45 : Math.PI;
        const offFF = gallop ? 0.45 : Math.PI * 1.5;
        felineHind(Math.sin(ph + offFH) * amp * sAmp * 0.8, Math.max(0, Math.cos(ph + offFH)) * amp, p, c);
        limb(ctx, hx + 5, hy, 15, HA[0], 9.5, 14, HA[1], 6.2, 9, HA[2], 5);
        felineFore(Math.sin(ph + offFF) * amp * sAmp * 0.8, Math.max(0, Math.cos(ph + offFF)) * amp, p, c);
        limb(ctx, sx - 4, sy, 15, FA[0], 8.5, 18, FA[1], 5.8);
      }

      // tail: long, tip curled up (hangs straight down when lounging)
      const tsw = Math.sin(w.time * 1.5 + this.tailPh) * 6;
      // tail = cubic Bézier P0..P3 (hangs straight down when lounging), tip curls up
      const T = TAIL;
      T[0] = hx - 12;
      T[1] = hy - 4;
      if (perch) {
        T[2] = hx - 22; T[3] = hy + 6;
        T[4] = hx - 20 + tsw * 0.4; T[5] = hy + 30;
        T[6] = hx - 18 + tsw; T[7] = hy + 50;
      } else {
        const lift = c * 6 + (gallop ? 8 : 0);
        T[2] = hx - 30; T[3] = hy + 4 - lift;
        T[4] = hx - 46; T[5] = hy + 12 + tsw * 0.5 - lift;
        T[6] = hx - 58; T[7] = hy + 2 + tsw - lift;
      }
      ctx.strokeStyle = pal.body;
      ctx.lineWidth = 4.4;
      ctx.beginPath();
      ctx.moveTo(T[0], T[1]);
      ctx.bezierCurveTo(T[2], T[3], T[4], T[5], T[6], T[7]);
      ctx.stroke();
      const tx = T[6];
      const ty = T[7];
      ctx.lineWidth = 3.4;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      if (perch) ctx.quadraticCurveTo(tx + 1, ty + 7, tx + 5, ty + 6);
      else ctx.quadraticCurveTo(tx - 7, ty - 2, tx - 6, ty - 10);
      ctx.stroke();
      // dark rings sitting ON the curve (perpendicular dashes from the Bézier tangent)
      ctx.strokeStyle = pal.ros;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        const u = 0.42 + i * 0.13;
        const v = 1 - u;
        const bx = v * v * v * T[0] + 3 * v * v * u * T[2] + 3 * v * u * u * T[4] + u * u * u * T[6];
        const by = v * v * v * T[1] + 3 * v * v * u * T[3] + 3 * v * u * u * T[5] + u * u * u * T[7];
        const dx = 3 * v * v * (T[2] - T[0]) + 6 * v * u * (T[4] - T[2]) + 3 * u * u * (T[6] - T[4]);
        const dy = 3 * v * v * (T[3] - T[1]) + 6 * v * u * (T[5] - T[3]) + 3 * u * u * (T[7] - T[5]);
        const len = Math.hypot(dx, dy) || 1;
        const nx = (-dy / len) * 2.3;
        const ny = (dx / len) * 2.3;
        ctx.moveTo(bx - nx, by - ny);
        ctx.lineTo(bx + nx, by + ny);
      }
      ctx.stroke();

      // torso with rosettes
      ctx.fillStyle = pal.body;
      felineTorso(ctx, hx, hy, sx, sy, br, -2 + (perch ? 2 : 0), 12);
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = pal.light;
      ctx.beginPath();
      ctx.ellipse((hx + sx) / 2, sy + 12, 32, 6, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = pal.dark;
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      ctx.ellipse((hx + sx) / 2 - 3, (hy + sy) / 2 - 13, 36, 4.5, 0, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = 1;
      // rosettes: dark broken rings with a warm centre
      ctx.fillStyle = pal.rosIn;
      ctx.beginPath();
      for (const r of this.rosettes) {
        const rx = lerp(hx - 12, sx + 10, r.u);
        const ry = lerp(hy, sy, r.u) - 3 + r.v * 9.5;
        ctx.moveTo(rx + 1.05 * r.s, ry);
        ctx.arc(rx, ry, 1.05 * r.s, 0, TAU);
      }
      ctx.fill();
      ctx.strokeStyle = pal.ros;
      ctx.lineWidth = 0.95;
      ctx.beginPath();
      for (const r of this.rosettes) {
        const rx = lerp(hx - 12, sx + 10, r.u);
        const ry = lerp(hy, sy, r.u) - 3 + r.v * 9.5;
        const rr = 1.85 * r.s;
        for (let q = 0; q < 3; q++) {
          const a0 = r.a + q * 2.1;
          ctx.moveTo(rx + Math.cos(a0) * rr, ry + Math.sin(a0) * rr);
          ctx.arc(rx, ry, rr, a0, a0 + 1.25);
        }
      }
      ctx.stroke();
      ctx.restore();
      if (mode === 'ground') this.drawSnowOnBack(ctx, hx - 10, hy - 10, (hx + sx) / 2, (hy + sy) / 2 - 16, sx + 6, sy - 12);

      // near legs
      ctx.strokeStyle = pal.body;
      ctx.fillStyle = pal.light;
      if (perch) {
        const sw = Math.sin(w.time * 1.1 + this.seed + 1) * 0.1;
        limb(ctx, sx, sy + 6, 14, 0.04 + sw, 7, 17, -0.02 + sw, 5.5);
        ctx.beginPath();
        ctx.ellipse(FX + 1, FY + 1, 3.6, 2.4, 0, 0, TAU);
        ctx.fill();
        limb(ctx, hx + 2, hy + 6, 14, 0.1 - sw, 8, 16, 0.02 - sw, 5.5);
        ctx.beginPath();
        ctx.ellipse(FX + 1, FY + 1, 3.6, 2.4, 0, 0, TAU);
        ctx.fill();
      } else {
        felineHind(Math.sin(ph) * amp * sAmp * 0.8, Math.max(0, Math.cos(ph)) * amp, p, c);
        limb(ctx, hx, hy, 15, HA[0], 10, 14, HA[1], 6.5, 9, HA[2], 5.4);
        ctx.beginPath();
        ctx.ellipse(FX + 1.5, FY - 1, 3.8, 2.4, 0, 0, TAU);
        ctx.fill();
        const offNF = gallop ? 0.1 : Math.PI * 0.5;
        felineFore(Math.sin(ph + offNF) * amp * sAmp * 0.8, Math.max(0, Math.cos(ph + offNF)) * amp, p, c);
        limb(ctx, sx, sy, 15, FA[0], 9, 18, FA[1], 6);
        ctx.beginPath();
        ctx.ellipse(FX + 1.5, FY - 1, 3.9, 2.4, 0, 0, TAU);
        ctx.fill();
        // leg spots
        ctx.fillStyle = pal.ros;
        ctx.beginPath();
        ctx.arc(hx + 4, hy + 10, 1.1, 0, TAU);
        ctx.moveTo(sx + 2, sy + 12);
        ctx.arc(sx + 1, sy + 12, 1.1, 0, TAU);
        ctx.fill();
      }

      // neck + head
      const hd = this.head;
      const hcx = sx + 15 + (perch ? 2 : 0);
      const hcy = sy - 8 - hd * 6 + c * 3 + (perch ? 2 + Math.max(0, -hd) * 5 : 0);
      ctx.fillStyle = pal.body;
      ctx.beginPath();
      ctx.moveTo(sx - 4, sy - 10);
      ctx.quadraticCurveTo(hcx - 6, hcy - 8, hcx, hcy - 3);
      ctx.lineTo(hcx + 1, hcy + 6);
      ctx.quadraticCurveTo(sx + 10, sy + 6, sx + 6, sy + 9);
      ctx.closePath();
      ctx.fill();
      ctx.save();
      ctx.translate(hcx, hcy);
      ctx.rotate(-hd * 0.25);
      // ear
      ctx.fillStyle = pal.dark;
      ctx.beginPath();
      ctx.arc(-3.5, -7, 2.9, 0, TAU);
      ctx.fill();
      ctx.fillStyle = pal.light;
      ctx.beginPath();
      ctx.arc(-3.3, -6.7, 1.3, 0, TAU);
      ctx.fill();
      // skull + muzzle
      ctx.fillStyle = pal.body;
      ctx.beginPath();
      ctx.ellipse(0, 0, 8.5, 7.2, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = pal.light;
      ctx.beginPath();
      ctx.ellipse(6.4, 2.6, 5, 3.8, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = pal.nose;
      ctx.beginPath();
      ctx.moveTo(8.6, -0.6);
      ctx.lineTo(11.6, -0.2);
      ctx.lineTo(10.4, 1.8);
      ctx.closePath();
      ctx.fill();
      // head spots
      ctx.fillStyle = pal.ros;
      ctx.beginPath();
      const spots = [-2, -3.5, 0.5, -5, -4.5, 0, -1.5, 3, 2.5, -5.2];
      for (let i = 0; i < spots.length; i += 2) {
        ctx.moveTo(spots[i] + 0.8, spots[i + 1]);
        ctx.arc(spots[i], spots[i + 1], 0.8, 0, TAU);
      }
      ctx.fill();
      // eye
      const closed = this.blink > 0 || (this.state === 'perch' && this.stateTime > 3 && hd < -0.3);
      ctx.fillStyle = pal.eye;
      ctx.beginPath();
      if (closed) ctx.ellipse(3.4, -2, 1.8, 0.4, 0, 0, TAU);
      else ctx.ellipse(3.4, -2.1, 1.8, 1.2, -0.1, 0, TAU);
      ctx.fill();
      if (!closed) {
        ctx.fillStyle = '#1a1208';
        ctx.beginPath();
        ctx.ellipse(3.7, -2.1, 0.45, 1, 0, 0, TAU);
        ctx.fill();
      }
      ctx.strokeStyle = pal.nose;
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(10.4, 1.8);
      ctx.quadraticCurveTo(9.8, 4.2, 7, 4.4);
      ctx.stroke();
      ctx.restore();
    }
  }

  /* ============================================================= GIRAFFE */
  const GIR_PAL = { body: [214, 164, 92], patch: [132, 74, 36], light: [238, 214, 168], mane: [104, 60, 28], dark: [168, 118, 64] };

  class Giraffe extends Animal {
    constructor(world, o) {
      super(world, Object.assign({ species: 'giraffe' }, o));
      this.neck = 0;
      this.patches = [];
      const r = SV.rng.mulberry32((this.seed * 77) | 0);
      const blob = () => [0.7 + r() * 0.5, 0.7 + r() * 0.5, 0.7 + r() * 0.5, 0.7 + r() * 0.5, 0.7 + r() * 0.5, 0.7 + r() * 0.5];
      // irregular reticulated patches on a jittered grid
      for (let row = 0; row < 3; row++) {
        for (let col = 0; col < 7; col++) {
          this.patches.push({ x: -25 + col * 8.2 + (row % 2) * 4 + (r() - 0.5) * 2, y: -86 + row * 7 + (r() - 0.5) * 2, s: 2.7 + r() * 0.9, pts: blob() });
        }
      }
      for (let i = 0; i < 10; i++) this.patches.push({ neck: true, u: 0.08 + (i / 10) * 0.84, o: (i % 2) - 0.5, s: 1.7 + r() * 0.7, pts: blob() });
    }
    think(dt) {
      const m = this.mods;
      const base = this.spec.walk * m.speed;
      if (this.state === 'walk') {
        this.targetSpeed = base;
        this.wanderZ();
        this.neck = damp(this.neck, 0, 1.5, dt);
        if (perSecond(0.045, dt)) this.setState('browse');
      } else if (this.state === 'browse') {
        this.targetSpeed = 0;
        this.neck = damp(this.neck, 1, 1.2, dt);
        if (this.stateTime > 6) this.setState('walk');
      } else this.setState('walk');
    }
    moodFor() {
      return this.state === 'browse' ? 'relaxed' : null;
    }
    draw(ctx) {
      const w = this.world;
      const P = w.weather.params;
      const k = this.k;
      const x = this.sx;
      const y = this.y;
      const pal = this.palette(GIR_PAL);
      shadow(ctx, x, y, 30 * k, P.sun);
      ctx.save();
      ctx.translate(x, y - this.hop * k);
      ctx.scale(k * this.facing, k);
      const walk = clamp(this.speed / this.spec.walk, 0, 3);
      const amp = Math.min(1, walk);
      const ph = this.phase;
      ctx.lineCap = 'round';
      // legs — pacing gait (both legs on one side move together)
      const legPair = (offs, col, wdt) => {
        ctx.strokeStyle = col;
        const s = Math.sin(ph + offs) * amp;
        const L = Math.max(0, Math.cos(ph + offs)) * amp;
        limb(ctx, -20, -70, 36, 0.05 + s * 0.28, wdt, 34, -0.02 + s * 0.28 - L * 0.5, wdt * 0.8);
        limb(ctx, 20, -72, 36, s * 0.3, wdt, 36, s * 0.3 - L * 0.5, wdt * 0.8);
      };
      legPair(Math.PI, pal.dark, 4.6);
      // tail
      ctx.strokeStyle = pal.dark;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-28, -80);
      ctx.quadraticCurveTo(-34, -66, -33 + Math.sin(w.time * 2 + this.seed) * 3, -54);
      ctx.stroke();
      // body
      ctx.fillStyle = pal.body;
      ctx.beginPath();
      ctx.ellipse(0, -78, 30, 13, -0.12, 0, TAU);
      ctx.fill();
      // neck (raised or lowered to browse)
      const nb = this.neck;
      const headX = lerp(40, 58, nb);
      const headY = lerp(-150, -112, nb);
      ctx.strokeStyle = pal.body;
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(18, -84);
      ctx.quadraticCurveTo(lerp(30, 44, nb), lerp(-112, -96, nb), headX - 4, headY + 6);
      ctx.stroke();
      ctx.strokeStyle = pal.mane;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(14, -90);
      ctx.quadraticCurveTo(lerp(25, 40, nb), lerp(-118, -101, nb), headX - 7, headY + 3);
      ctx.stroke();
      // patches
      ctx.fillStyle = pal.patch;
      ctx.beginPath();
      for (const pt of this.patches) {
        let px;
        let py;
        if (pt.neck) {
          const u = pt.u;
          const cx = lerp(30, 44, nb);
          const cy = lerp(-112, -96, nb);
          px = (1 - u) * (1 - u) * 18 + 2 * (1 - u) * u * cx + u * u * (headX - 4) + pt.o * 3;
          py = (1 - u) * (1 - u) * -84 + 2 * (1 - u) * u * cy + u * u * (headY + 6);
        } else {
          px = pt.x;
          py = pt.y;
          const ex = px / 30;
          const ey = (py + 78) / 13;
          if (ex * ex + ey * ey > 0.78) continue;
        }
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * TAU + 0.3;
          const rr = pt.s * pt.pts[k];
          const qx = px + Math.cos(a) * rr * 1.15;
          const qy = py + Math.sin(a) * rr * 0.85;
          if (k === 0) ctx.moveTo(qx, qy);
          else ctx.lineTo(qx, qy);
        }
        ctx.closePath();
      }
      ctx.fill();
      // head
      ctx.save();
      ctx.translate(headX, headY);
      ctx.rotate(0.35 + nb * 0.5);
      ctx.fillStyle = pal.body;
      ctx.beginPath();
      ctx.ellipse(3, 0, 8, 3.6, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = pal.light;
      ctx.beginPath();
      ctx.ellipse(8, 0.6, 3, 2.4, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = pal.mane;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-1, -2.5);
      ctx.lineTo(-2, -7);
      ctx.moveTo(1.5, -2.8);
      ctx.lineTo(1, -7.2);
      ctx.stroke();
      ctx.fillStyle = pal.mane;
      ctx.beginPath();
      ctx.arc(-2, -7.4, 1.1, 0, TAU);
      ctx.arc(1, -7.6, 1.1, 0, TAU);
      ctx.fill();
      ctx.restore();
      legPair(0, pal.body, 5);
      ctx.restore();
    }
  }

  /* ============================================================== GROUPS */
  class Group {
    constructor(world, members) {
      this.world = world;
      this.members = members;
      this.leader = members[0];
      members.forEach((m, i) => {
        m.group = this;
        m.memberIdx = i;
      });
      this.state = 'walk';
      this.stateTime = 0;
      this.timer = rand(8, 14);
    }
    anyFleeing() {
      for (let i = 0; i < this.members.length; i++) if (this.members[i].fleeing) return true;
      return false;
    }
    update(dt) {
      this.stateTime += dt;
    }
  }

  /** Lion pride: slow group patrol interrupted by short rests (more often in heat / dry season). */
  class Pride extends Group {
    constructor(world, members) {
      super(world, members);
      this.state = 'patrol';
    }
    update(dt) {
      super.update(dt);
      const m = this.world.mods.lion;
      const wx = this.world.weather.current;
      const stormy = wx === 'thunderstorm' || wx === 'tornado';
      this.timer -= dt;
      if (this.state === 'patrol') {
        if (this.timer <= 0) {
          const pRest = clamp(0.42 * m.rest, 0, 0.95);
          if (!stormy && !this.anyFleeing() && chance(pRest)) {
            this.state = 'rest';
            this.timer = rand(5, 9) * clamp(m.rest, 0.5, 2.2);
          } else this.timer = rand(8, 15) / clamp(m.activity, 0.5, 2);
          this.stateTime = 0;
        }
      } else if (this.state === 'rest') {
        if (this.timer <= 0 || stormy || this.anyFleeing()) {
          this.state = 'patrol';
          this.timer = rand(9, 16) / clamp(m.activity, 0.5, 2);
          this.stateTime = 0;
        }
      }
    }
  }

  /** Elephant herd: slow walk; thirst builds (faster in the dry season) → whole herd drinks at the waterhole. */
  class Herd extends Group {
    constructor(world, members) {
      super(world, members);
      this.thirst = 0.35;
      this.cooldown = 0; // after a drinking session the herd moves on before drinking again
    }
    update(dt) {
      super.update(dt);
      const w = this.world;
      const m = w.mods.elephant;
      const wx = w.weather.current;
      const L = this.leader;
      if (this.state === 'walk') {
        this.thirst = clamp(this.thirst + dt * 0.014 * m.drink, 0, 1.2);
        this.cooldown = Math.max(0, this.cooldown - dt);
        if (this.thirst > 0.55 && this.cooldown <= 0 && !this.anyFleeing() && wx !== 'tornado' && wx !== 'thunderstorm' && L.state === 'walk') {
          const pond = w.pond;
          const ahead = pond.x - pond.rx - L.x;
          if (ahead > 60 && ahead < 320) {
            this.state = 'drink';
            this.stateTime = 0;
            this.thirst = 0;
            for (const e of this.members) e.drinkDone = false;
          }
        }
      } else if (this.state === 'drink') {
        let done = true;
        for (const e of this.members) if (!e.drinkDone) done = false;
        if (done || this.stateTime > 34 || wx === 'tornado' || wx === 'thunderstorm' || this.anyFleeing()) {
          this.state = 'walk';
          this.stateTime = 0;
          this.thirst = done ? 0 : this.thirst * 0.5;
          this.cooldown = 40;
          for (const e of this.members) e.drinkDone = true;
        }
      }
    }
  }

  SV.Animal = Animal;
  SV.Lion = Lion;
  SV.Elephant = Elephant;
  SV.Leopard = Leopard;
  SV.Giraffe = Giraffe;
  SV.Pride = Pride;
  SV.Herd = Herd;
})();
