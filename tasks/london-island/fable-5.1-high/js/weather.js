/* global THREE, Utils, LAYOUT */
'use strict';

const C = hex => new THREE.Color(hex);

/**
 * Seasonal parameter table. Every numeric value is blended linearly by the current
 * season weights; colour arrays are blended per component.
 */
const SEASONS = [
  {
    name: 'Spring', zh: '春', icon: '🌸',
    fogNear: 20, fogFar: 92, fogTint: C(0xdfe8f0), sunMul: 0.85, ambientMul: 1.08,
    sunTint: C(0xfff4e6), elevation: 0.85, windMul: 0.8, waveAmp: 1.0,
    grass: C(0x7dd05e), foliage: [C(0x8fd96a), C(0xf4a7c7), C(0xffc8da), C(0x9ee07a)],
    pine: [C(0x3f8f4a)], water: [C(0x4aa3c9), C(0x8fd4e3)]
  },
  {
    name: 'Summer', zh: '夏', icon: '☀️',
    fogNear: 60, fogFar: 260, fogTint: C(0xffe6c4), sunMul: 1.25, ambientMul: 1.0,
    sunTint: C(0xfff0c0), elevation: 1.0, windMul: 0.6, waveAmp: 1.0,
    grass: C(0x5cb847), foliage: [C(0x3f9a3a), C(0x4fae45), C(0x2f8a46), C(0x6cbf3f)],
    pine: [C(0x2f7a3e)], water: [C(0x3c8fd6), C(0x7ac5f2)]
  },
  {
    name: 'Autumn', zh: '秋', icon: '🍁',
    fogNear: 40, fogFar: 160, fogTint: C(0xf3d9b8), sunMul: 1.0, ambientMul: 0.95,
    sunTint: C(0xffdcae), elevation: 0.8, windMul: 1.2, waveAmp: 1.0,
    grass: C(0xa3a64c), foliage: [C(0xe07a2a), C(0xd9502a), C(0xf0b53a), C(0xc9802f)],
    pine: [C(0x3a7044)], water: [C(0x4f86a8), C(0x86b7cf)]
  },
  {
    name: 'Winter', zh: '冬', icon: '❄️',
    fogNear: 30, fogFar: 120, fogTint: C(0xd8e2f0), sunMul: 0.8, ambientMul: 1.1,
    sunTint: C(0xe8f0ff), elevation: 0.6, windMul: 1.6, waveAmp: 0.3,
    grass: C(0xdfe7f0), foliage: [C(0xdce6ee), C(0xcfdbe6), C(0xe6edf3), C(0xd3dfe8)],
    pine: [C(0x2d5f45)], water: [C(0x9fc6dd), C(0xd0e8f2)]
  }
];

/**
 * SeasonCycle — advances through the four seasons (30 s each by default) and keeps a
 * smoothed weight vector [spring, summer, autumn, winter].
 *
 * Transition logic: `target` is a one-hot vector of the current season; `weights`
 * chase it with exponential smoothing (k = 1 − e^(−dt·rate)) and are re-normalised.
 * This gives a continuous cross-fade (~3–4 s) for fog, colours, sun height and
 * particle spawn permits — the same path is used for automatic and manual changes.
 */
class SeasonCycle {
  constructor(duration = 30) {
    this.duration = duration;
    this.index = 0;
    this.timer = 0;
    this.auto = true;
    this.blendRate = 1.0;
    this.weights = [1, 0, 0, 0];
    this.target = [1, 0, 0, 0];
  }

  setSeason(i) {
    this.index = ((i % 4) + 4) % 4;
    this.timer = 0;
    this.target = [0, 0, 0, 0];
    this.target[this.index] = 1;
  }

  update(dt) {
    if (this.auto) {
      this.timer += dt;
      if (this.timer >= this.duration) {
        this.timer -= this.duration;
        this.setSeason(this.index + 1);
      }
    }
    const k = 1 - Math.exp(-dt * this.blendRate);
    let sum = 0;
    for (let i = 0; i < 4; i++) {
      this.weights[i] += (this.target[i] - this.weights[i]) * k;
      if (this.weights[i] < 1e-4) this.weights[i] = 0;
      sum += this.weights[i];
    }
    for (let i = 0; i < 4; i++) this.weights[i] /= sum;
  }

  get dominant() {
    let best = 0;
    for (let i = 1; i < 4; i++) if (this.weights[i] > this.weights[best]) best = i;
    return best;
  }

  /** Weighted blend of a numeric parameter. */
  blend(key) {
    let v = 0;
    for (let i = 0; i < 4; i++) v += SEASONS[i][key] * this.weights[i];
    return v;
  }

  /** Weighted blend of a colour parameter (optionally indexed into an array). */
  blendColor(out, key, idx) {
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < 4; i++) {
      const v = SEASONS[i][key];
      const c = idx === undefined ? v : v[idx];
      r += c.r * this.weights[i]; g += c.g * this.weights[i]; b += c.b * this.weights[i];
    }
    return out.setRGB(r, g, b);
  }
}

/* ===================================================================== Particles
 * Every system below pre-allocates a fixed pool. A particle has a `state`:
 *   0 = falling / alive   1 = landed (leaves only)   2 = hidden (pooled)
 * The season weight turns into a spawn *permit* count. Slots below the permit are
 * (re)spawned when free, slots above it finish their fall and then park as hidden,
 * so weather fades in/out naturally and nothing is ever allocated at runtime.
 */

const LAND_R2 = (LAYOUT.islandRadius - 0.5) * (LAYOUT.islandRadius - 0.5);

/** Autumn leaves — InstancedMesh; each leaf spins, flutters and sways in the wind. */
class LeafParticles {
  constructor(parent, max, rng) {
    this.max = max; this.rng = rng; this.alive = 0;
    this.material = Utils.toon(0xffffff, { side: THREE.DoubleSide, steps: 3 });
    this.mesh = new THREE.InstancedMesh(Utils.leafGeometry(0.62), this.material, max);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    parent.add(this.mesh);

    const F = () => new Float32Array(max);
    this.px = F(); this.py = F(); this.pz = F();
    this.rx = F(); this.ry = F(); this.rz = F();
    this.vrx = F(); this.vry = F(); this.vrz = F();
    this.speed = F(); this.phase = F(); this.freq = F(); this.sway = F(); this.scale = F(); this.timer = F();
    this.state = new Uint8Array(max).fill(2);
    this.dummy = new THREE.Object3D();

    const palette = [0xe8742a, 0xd94a2a, 0xf2b63a, 0xc9682a, 0x9e3d22, 0xf08a3c].map(c => new THREE.Color(c));
    for (let i = 0; i < max; i++) {
      this.mesh.setColorAt(i, palette[i % palette.length]);
      this._hide(i);
    }
    this.mesh.instanceColor.needsUpdate = true;
  }

  _spawn(i) {
    const r = Math.sqrt(this.rng()) * 30, a = this.rng() * Utils.TAU;
    this.px[i] = Math.cos(a) * r; this.pz[i] = Math.sin(a) * r;
    this.py[i] = 14 + this.rng() * 12;
    this.rx[i] = this.rng() * Utils.TAU; this.ry[i] = this.rng() * Utils.TAU; this.rz[i] = this.rng() * Utils.TAU;
    this.vrx[i] = (this.rng() - 0.5) * 4; this.vry[i] = (this.rng() - 0.5) * 4; this.vrz[i] = (this.rng() - 0.5) * 3;
    this.speed[i] = 1.2 + this.rng() * 1.0;
    this.phase[i] = this.rng() * Utils.TAU;
    this.freq[i] = 1.2 + this.rng() * 1.8;
    this.sway[i] = 0.7 + this.rng() * 1.1;
    this.scale[i] = 0.7 + this.rng() * 0.6;
    this.state[i] = 0;
  }

  _hide(i) {
    this.state[i] = 2;
    this.dummy.position.set(0, -60, 0);
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.scale.setScalar(0.0001);
    this.dummy.updateMatrix();
    this.mesh.setMatrixAt(i, this.dummy.matrix);
  }

  _write(i) {
    const d = this.dummy;
    d.position.set(this.px[i], this.py[i], this.pz[i]);
    d.rotation.set(this.rx[i], this.ry[i], this.rz[i]);
    d.scale.setScalar(this.scale[i]);
    d.updateMatrix();
    this.mesh.setMatrixAt(i, d.matrix);
  }

  update(dt, time, wind, weight) {
    const permit = Math.round(this.max * weight);
    let alive = 0;
    for (let i = 0; i < this.max; i++) {
      const st = this.state[i];
      if (st === 2) {
        if (i < permit) this._spawn(i); else continue;
      } else if (st === 1) {
        // Landed: rest on the grass for a while, then recycle
        this.timer[i] -= dt;
        if (this.timer[i] <= 0) { if (i < permit) this._spawn(i); else { this._hide(i); continue; } }
        else { alive++; continue; }
      }
      // --- Falling physics ---
      // flutter: the descent speed pulses with the sway so the leaf "catches air"
      const ph = time * this.freq[i] + this.phase[i];
      const flutter = 0.65 + 0.35 * Math.abs(Math.sin(ph));
      this.py[i] -= this.speed[i] * flutter * dt;
      // side-to-side sway (sin/cos) + global wind
      this.px[i] += (Math.sin(ph) * this.sway[i] + wind.x * 0.6) * dt;
      this.pz[i] += (Math.cos(ph * 0.7) * this.sway[i] * 0.6 + wind.z * 0.6) * dt;
      // tumbling rotation
      this.rx[i] += this.vrx[i] * dt; this.ry[i] += this.vry[i] * dt; this.rz[i] += this.vrz[i] * dt;

      const r2 = this.px[i] * this.px[i] + this.pz[i] * this.pz[i];
      if (this.py[i] < 0.1 && r2 < LAND_R2) {
        // touch-down on the island: lie flat for 2–6 s
        this.state[i] = 1;
        this.py[i] = 0.09;
        this.rx[i] = -Math.PI / 2; this.ry[i] = 0;
        this.timer[i] = 2 + this.rng() * 4;
      } else if (this.py[i] < -10) {
        // fell past the island: recycle immediately
        if (i < permit) this._spawn(i); else { this._hide(i); continue; }
      }
      this._write(i);
      alive++;
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.visible = alive > 0;
    this.alive = alive;
  }
}

/** Snowflakes — THREE.Points with a soft sprite; sways gently, recycled on touch-down. */
class SnowParticles {
  constructor(parent, max, rng) {
    this.max = max; this.rng = rng; this.alive = 0;
    this.positions = new Float32Array(max * 3);
    const F = () => new Float32Array(max);
    this.speed = F(); this.phase = F(); this.swayAmp = F();
    this.state = new Uint8Array(max).fill(2);
    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    this.material = new THREE.PointsMaterial({
      map: Utils.softCircleTexture(64, 0.35), size: 0.45, sizeAttenuation: true, color: 0xffffff,
      transparent: true, opacity: 0.95, depthWrite: false
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    parent.add(this.points);
    for (let i = 0; i < max; i++) this._hide(i);
  }

  _spawn(i) {
    const r = Math.sqrt(this.rng()) * 31, a = this.rng() * Utils.TAU;
    this.positions[i * 3] = Math.cos(a) * r;
    this.positions[i * 3 + 1] = 12 + this.rng() * 14;
    this.positions[i * 3 + 2] = Math.sin(a) * r;
    this.speed[i] = 1.2 + this.rng() * 1.3;
    this.phase[i] = this.rng() * Utils.TAU;
    this.swayAmp[i] = 0.3 + this.rng() * 0.6;
    this.state[i] = 0;
  }

  _hide(i) {
    this.state[i] = 2;
    this.positions[i * 3] = 0; this.positions[i * 3 + 1] = -999; this.positions[i * 3 + 2] = 0;
  }

  update(dt, time, wind, weight) {
    const permit = Math.round(this.max * weight);
    const p = this.positions;
    let alive = 0;
    for (let i = 0; i < this.max; i++) {
      if (this.state[i] === 2) { if (i < permit) this._spawn(i); else continue; }
      const k = i * 3, ph = time * 1.1 + this.phase[i];
      p[k + 1] -= this.speed[i] * dt;
      p[k] += (Math.sin(ph) * this.swayAmp[i] + wind.x * 0.5) * dt;
      p[k + 2] += (Math.cos(ph * 0.8) * this.swayAmp[i] * 0.8 + wind.z * 0.5) * dt;
      const r2 = p[k] * p[k] + p[k + 2] * p[k + 2];
      if ((p[k + 1] < 0.1 && r2 < LAND_R2) || p[k + 1] < -12) {
        if (i < permit) this._spawn(i); else { this._hide(i); continue; }
      }
      alive++;
    }
    this.posAttr.needsUpdate = true;
    this.points.visible = alive > 0;
    this.alive = alive;
  }
}

/** Summer motes — golden pollen by day, fireflies by night (additive points). */
class PollenParticles {
  constructor(parent, max, rng) {
    this.max = max; this.rng = rng; this.alive = 0;
    this.positions = new Float32Array(max * 3);
    this.phase = new Float32Array(max);
    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    this.material = new THREE.PointsMaterial({
      map: Utils.softCircleTexture(32, 0.2), size: 0.28, sizeAttenuation: true, color: 0xffd36a,
      transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.visible = false;
    parent.add(this.points);
    this.day = new THREE.Color(0xffd36a);
    this.night = new THREE.Color(0xb8ff5a);
    for (let i = 0; i < max; i++) this._spawn(i);
  }
  _spawn(i) {
    const r = Math.sqrt(this.rng()) * 21, a = this.rng() * Utils.TAU;
    this.positions[i * 3] = Math.cos(a) * r;
    this.positions[i * 3 + 1] = 0.5 + this.rng() * 6;
    this.positions[i * 3 + 2] = Math.sin(a) * r;
    this.phase[i] = this.rng() * Utils.TAU;
  }
  update(dt, time, weight, dayFactor) {
    const opacity = weight * 0.85;
    this.points.visible = opacity > 0.01;
    this.alive = this.points.visible ? this.max : 0;
    if (!this.points.visible) return;
    this.material.opacity = opacity;
    this.material.color.lerpColors(this.night, this.day, dayFactor);
    this.material.size = 0.22 + 0.12 * (1 - dayFactor);
    const p = this.positions;
    for (let i = 0; i < this.max; i++) {
      const k = i * 3, ph = this.phase[i];
      p[k] += Math.sin(time * 0.5 + ph) * 0.5 * dt;
      p[k + 1] += Math.sin(time * 0.8 + ph * 1.3) * 0.35 * dt + 0.05 * dt;
      p[k + 2] += Math.cos(time * 0.45 + ph) * 0.5 * dt;
      if (p[k + 1] > 9 || p[k + 1] < 0.3 || p[k] * p[k] + p[k + 2] * p[k + 2] > 23 * 23) this._spawn(i);
    }
    this.posAttr.needsUpdate = true;
  }
}

/** Mist — large soft sprites hugging the ground; strongest in spring and at dawn. */
class MistLayer {
  constructor(parent, count, rng) {
    this.group = new THREE.Group();
    parent.add(this.group);
    this.items = [];
    this.alive = 0;
    const tex = Utils.softCircleTexture(128, 0);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.SpriteMaterial({ map: tex, color: 0xffffff, transparent: true, opacity: 0, depthWrite: false });
      const sp = new THREE.Sprite(mat);
      const w = 11 + rng() * 8;
      sp.scale.set(w, w * 0.38, 1);
      this.group.add(sp);
      this.items.push({
        sp, mat, angle: rng() * Utils.TAU, radius: 3 + rng() * 23, y: 0.8 + rng() * 2.2,
        speed: (rng() - 0.5) * 0.05, phase: rng() * Utils.TAU, base: 0.22 + rng() * 0.25
      });
    }
  }
  update(dt, time, springW, dawnFactor, fogColor) {
    const strength = Utils.clamp(springW * 0.65 + dawnFactor * 0.25, 0, 1);
    this.group.visible = strength > 0.005;
    this.alive = this.group.visible ? this.items.length : 0;
    if (!this.group.visible) return;
    for (const m of this.items) {
      m.angle += m.speed * dt;
      m.sp.position.set(Math.cos(m.angle) * m.radius, m.y + Math.sin(time * 0.3 + m.phase) * 0.3, Math.sin(m.angle) * m.radius);
      m.mat.opacity = m.base * strength * (0.8 + 0.2 * Math.sin(time * 0.5 + m.phase));
      m.mat.color.copy(fogColor).lerp(MistLayer.WHITE, 0.4);
    }
  }
}
MistLayer.WHITE = new THREE.Color(0xffffff);

/** Spring drizzle — short line segments falling fast, tilted by the wind. */
class Drizzle {
  constructor(parent, max, rng) {
    this.max = max; this.rng = rng; this.alive = 0;
    this.positions = new Float32Array(max * 6);
    this.speed = new Float32Array(max);
    this.state = new Uint8Array(max).fill(2);
    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    this.material = new THREE.LineBasicMaterial({ color: 0xd4e6f4, transparent: true, opacity: 0.3, depthWrite: false });
    this.lines = new THREE.LineSegments(geo, this.material);
    this.lines.frustumCulled = false;
    this.lines.visible = false;
    parent.add(this.lines);
    for (let i = 0; i < max; i++) this._hide(i);
  }
  _spawn(i) {
    const r = Math.sqrt(this.rng()) * 30, a = this.rng() * Utils.TAU, k = i * 6;
    this.positions[k] = Math.cos(a) * r; this.positions[k + 1] = 10 + this.rng() * 12; this.positions[k + 2] = Math.sin(a) * r;
    this.speed[i] = 9 + this.rng() * 4;
    this.state[i] = 0;
  }
  _hide(i) {
    this.state[i] = 2;
    const k = i * 6;
    for (let j = 0; j < 6; j++) this.positions[k + j] = 0;
    this.positions[k + 1] = this.positions[k + 4] = -999;
  }
  update(dt, wind, weight) {
    const permit = Math.round(this.max * weight);
    const p = this.positions;
    let alive = 0;
    for (let i = 0; i < this.max; i++) {
      if (this.state[i] === 2) { if (i < permit) this._spawn(i); else continue; }
      const k = i * 6;
      p[k + 1] -= this.speed[i] * dt;
      p[k] += wind.x * 0.4 * dt; p[k + 2] += wind.z * 0.4 * dt;
      const r2 = p[k] * p[k] + p[k + 2] * p[k + 2];
      if ((p[k + 1] < 0.1 && r2 < LAND_R2) || p[k + 1] < -10) {
        if (i < permit) this._spawn(i); else { this._hide(i); continue; }
      }
      // tail end of the streak, leaning with the wind
      p[k + 3] = p[k] + wind.x * 0.04; p[k + 4] = p[k + 1] + 0.8; p[k + 5] = p[k + 2] + wind.z * 0.04;
      alive++;
    }
    this.posAttr.needsUpdate = true;
    this.material.opacity = 0.32 * Math.min(1, weight * 1.5);
    this.lines.visible = alive > 0;
    this.alive = alive;
  }
}

/**
 * WeatherSystem — owns the wind vector and all particle pools; translates season
 * weights + day/night state into spawn permits each frame.
 */
class WeatherSystem {
  constructor(parent, rng) {
    this.group = new THREE.Group();
    parent.add(this.group);
    this.wind = new THREE.Vector3(1, 0, 0);
    this.leaves = new LeafParticles(this.group, 650, rng);
    this.snow = new SnowParticles(this.group, 1800, rng);
    this.pollen = new PollenParticles(this.group, 140, rng);
    this.mist = new MistLayer(this.group, 22, rng);
    this.drizzle = new Drizzle(this.group, 260, rng);
    this.particleCount = 0;
  }

  update(dt, time, seasons, state, fogColor) {
    const w = seasons.weights;
    // Slowly varying wind with gusts; stronger in autumn/winter
    const gust = Math.sin(time * 0.35) * 0.6 + Math.sin(time * 1.3) * 0.25;
    const mul = seasons.blend('windMul');
    this.wind.set((1.0 + gust) * mul, 0, Math.cos(time * 0.21) * 0.7 * mul);

    this.leaves.update(dt, time, this.wind, w[2]);
    this.snow.update(dt, time, this.wind, w[3]);
    this.pollen.update(dt, time, w[1], state.dayFactor);
    this.mist.update(dt, time, w[0], state.dawnFactor, fogColor);
    this.drizzle.update(dt, this.wind, w[0]);

    this.particleCount = this.leaves.alive + this.snow.alive + this.pollen.alive + this.mist.alive + this.drizzle.alive;
  }
}
