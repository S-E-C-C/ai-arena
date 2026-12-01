'use strict';
/* =========================================================================
 * weather.js — WeatherSystem and its particle sub-systems
 *
 *   SnowSystem      THREE.Points + custom shader (per-flake size & alpha)
 *   LeafSystem      InstancedMesh of maple leaves (tumble, sway, land, fade)
 *   RainSystem      LineSegments drizzle for humid spring showers
 *   FireflySystem   additive glowing points on summer nights
 *   MistSystem      low-lying soft sprites → spring morning fog banks
 *   WindField       slowly varying global wind shared by all particles
 *
 * POOLING / RECYCLING STRATEGY (no allocations after start-up)
 *   Every system pre-allocates typed arrays (or particle objects) for its
 *   maximum budget. Live particles are always packed in [0, count):
 *     spawn → write into slot `count`, then count++
 *     death → copy the LAST live particle into the dead slot, count--
 *   ("swap-remove", O(1)). The GPU only draws `count` items via
 *   setDrawRange / InstancedMesh.count, and buffer uploads are limited with
 *   updateRange, so idle seasons cost almost nothing.
 *
 *   Target population = budget × seasonal weight × quality scale, so a season
 *   cross-fade naturally ramps particle counts up and down. When a season
 *   fades out, no new particles spawn and the existing ones finish their fall
 *   while the material opacity eases to zero.
 *
 * All particles live in the island's local space, so they bob with it and
 * "ground contact" is simply y ≈ 0 inside the rim.
 * ========================================================================= */

const WX_TOP = 19;           // spawn ceiling (island space)
const WX_RADIUS = 21;        // spawn disc radius
const WX_FLOOR = -18;        // recycle below this (fell past the island)
const LAND_R2 = 15.2 * 15.2; // inside this radius particles hit the grass

class WindField {
  constructor() { this.x = 0; this.z = 0; this.speed = 0; }
  /** Two incommensurate sines per axis → gusty but never repeating obviously. */
  update(time, S) {
    const gust = 1 + S.snow * 0.5 + S.leaves * 0.35;
    this.x = (0.55 + 0.45 * Math.sin(time * 0.17) + 0.25 * Math.sin(time * 0.53 + 1.3)) * gust;
    this.z = (0.25 * Math.sin(time * 0.23 + 0.7) + 0.15 * Math.sin(time * 0.61)) * gust;
    this.speed = Math.hypot(this.x, this.z);
  }
}

/** Shared point-sprite shader: per-particle size (world units) and alpha. */
function makePointMaterial(map, additive = false) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: map },
      uColor: { value: new THREE.Color(1, 1, 1) },
      uOpacity: { value: 1 },
      uScale: { value: 400 },          // viewport height / (2·tan(fov/2)), set on resize
    },
    vertexShader: /* glsl */`
      attribute float aSize; attribute float aAlpha;
      uniform float uScale; varying float vAlpha;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * uScale / max(-mv.z, 0.1);   // perspective size attenuation
        vAlpha = aAlpha;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap; uniform vec3 uColor; uniform float uOpacity; varying float vAlpha;
      void main() {
        vec4 t = texture2D(uMap, gl_PointCoord);
        float a = t.a * vAlpha * uOpacity;
        if (a < 0.01) discard;
        gl_FragColor = vec4(uColor * t.rgb, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

/* ======================================================================= */
class SnowSystem {
  constructor(parent, max) {
    this.max = max;
    this.count = 0;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max);        // fall speed
    this.phase = new Float32Array(max);      // flutter phase
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.life = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos);
    g.setAttribute('aSize', this.aSize);
    g.setAttribute('aAlpha', this.aAlpha);
    g.setDrawRange(0, 0);
    this.material = makePointMaterial(Tex.snowflake());
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    parent.add(this.points);
  }

  spawn(fill) {
    if (this.count >= this.max) return;
    const i = this.count++;
    const a = rand(0, TAU), r = Math.sqrt(rng()) * WX_RADIUS;
    this.pos[i * 3] = Math.cos(a) * r;
    // "fill" mode (season just started) seeds the whole column so it does not
    // take 15 s for the first flakes to reach the ground.
    this.pos[i * 3 + 1] = fill ? rand(-6, WX_TOP) : rand(WX_TOP - 2, WX_TOP + 2);
    this.pos[i * 3 + 2] = Math.sin(a) * r;
    this.vel[i] = rand(0.9, 1.8);
    this.phase[i] = rand(0, TAU);
    this.size[i] = rand(0.14, 0.36);
    this.alpha[i] = 0;
    this.life[i] = 0;
  }

  kill(i) {
    const last = --this.count;
    if (i === last) return;
    this.pos[i * 3] = this.pos[last * 3];
    this.pos[i * 3 + 1] = this.pos[last * 3 + 1];
    this.pos[i * 3 + 2] = this.pos[last * 3 + 2];
    this.vel[i] = this.vel[last];
    this.phase[i] = this.phase[last];
    this.size[i] = this.size[last];
    this.alpha[i] = this.alpha[last];
    this.life[i] = this.life[last];
  }

  update(dt, wind, target) {
    // Spawn toward the target population (rate-limited so it ramps smoothly).
    const deficit = target - this.count;
    if (deficit > 0) {
      const n = Math.min(deficit, Math.ceil(700 * dt));
      const fill = this.count < target * 0.4;
      for (let k = 0; k < n; k++) this.spawn(fill);
    }
    // Snowflake physics: constant terminal fall speed (snow is light, so no
    // acceleration), sideways flutter from a per-flake sine, plus wind drift.
    // Iterate backwards so swap-remove never skips an unprocessed particle.
    for (let i = this.count - 1; i >= 0; i--) {
      const o = i * 3;
      this.life[i] += dt;
      this.phase[i] += dt * 1.4;
      const ph = this.phase[i];
      this.pos[o] += (wind.x * 0.7 + Math.sin(ph) * 0.35) * dt;
      this.pos[o + 1] -= this.vel[i] * dt;
      this.pos[o + 2] += (wind.z * 0.7 + Math.cos(ph * 0.8) * 0.35) * dt;
      this.alpha[i] = Math.min(1, this.life[i] * 2);       // fade in, no popping
      const x = this.pos[o], y = this.pos[o + 1], z = this.pos[o + 2];
      if ((y < 0.05 && x * x + z * z < LAND_R2) || y < WX_FLOOR || x * x + z * z > 900) this.kill(i);
    }
    const n = this.count;
    this.aPos.updateRange.count = n * 3; this.aPos.needsUpdate = true;
    this.aSize.updateRange.count = n; this.aSize.needsUpdate = true;
    this.aAlpha.updateRange.count = n; this.aAlpha.needsUpdate = true;
    this.points.geometry.setDrawRange(0, n);
    this.points.visible = n > 0;
  }
}

/* ======================================================================= */
class LeafSystem {
  constructor(parent, max, canopies) {
    this.max = max;
    this.count = 0;
    this.canopies = canopies;
    this.palette = [0xe8542a, 0xf07b22, 0xf5a623, 0xd93a2b, 0xc9632c, 0xf2c14e, 0xb8432a].map((c) => new THREE.Color(c));
    this.p = [];
    for (let i = 0; i < max; i++) {
      this.p.push({ x: 0, y: 0, z: 0, fall: 1, amp: 1, freq: 1, phase: 0, dirX: 1, dirZ: 0,
        drag: 1, rx: 0, ry: 0, rz: 0, spinX: 0, spinY: 0, scale: 1, col: 0, landed: false, timer: 0, life: 0 });
    }
    this.material = Mats.toon(0xffffff, { side: THREE.DoubleSide });
    this.mesh = new THREE.InstancedMesh(leafGeometry(), this.material, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // initialise instanceColor so the shader is compiled with per-instance colour
    for (let i = 0; i < max; i++) this.mesh.setColorAt(i, this.palette[i % this.palette.length]);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    parent.add(this.mesh);
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._v = new THREE.Vector3();
    this._s = new THREE.Vector3();
  }

  spawn(fill) {
    if (this.count >= this.max) return;
    const p = this.p[this.count++];
    if (this.canopies.length && rng() < 0.45) {
      // shed from a real tree crown
      const c = pick(this.canopies);
      p.x = c.x + rand(-c.r, c.r); p.y = c.y + rand(-0.2, 0.4); p.z = c.z + rand(-c.r, c.r);
    } else {
      const a = rand(0, TAU), r = Math.sqrt(rng()) * WX_RADIUS;
      p.x = Math.cos(a) * r; p.z = Math.sin(a) * r;
      p.y = fill ? rand(1, WX_TOP) : rand(WX_TOP - 2, WX_TOP + 2);
    }
    p.fall = rand(0.55, 1.0);
    p.amp = rand(0.7, 1.5);
    p.freq = rand(1.3, 2.3);
    p.phase = rand(0, TAU);
    const d = rand(0, TAU);
    p.dirX = Math.cos(d); p.dirZ = Math.sin(d);
    p.drag = rand(0.6, 1.1);
    p.rx = rand(0, TAU); p.ry = rand(0, TAU); p.rz = 0;
    p.spinX = rand(-3, 3); p.spinY = rand(-1.5, 1.5);
    p.scale = rand(0.8, 1.35);
    p.col = Math.floor(rng() * this.palette.length);
    p.landed = false;
    p.timer = 0;
    p.life = 0;
  }

  kill(i) {
    const last = --this.count;
    if (i !== last) { const t = this.p[i]; this.p[i] = this.p[last]; this.p[last] = t; }   // swap references
  }

  update(dt, wind, target) {
    const deficit = target - this.count;
    if (deficit > 0) {
      const n = Math.min(deficit, Math.ceil(160 * dt));
      const fill = this.count < target * 0.35;
      for (let k = 0; k < n; k++) this.spawn(fill);
    }
    for (let i = this.count - 1; i >= 0; i--) {
      const p = this.p[i];
      p.life += dt;
      if (!p.landed) {
        // FALLING-LEAF MODEL (pendulum glide):
        //  • lateral velocity = A·cos(φ)  → the leaf swings side to side along
        //    its own random direction (dirX, dirZ)
        //  • vertical speed is lowest mid-swing (gliding, max lift) and highest
        //    at the turning points (sin²φ term) where it "drops"
        //  • banks (rz) into the swing and flutters/spins about x and y
        //  • wind adds drift scaled by a per-leaf drag factor
        p.phase += p.freq * dt;
        const s = Math.sin(p.phase), c = Math.cos(p.phase);
        const lat = p.amp * c;
        p.x += (p.dirX * lat + wind.x * p.drag) * dt;
        p.z += (p.dirZ * lat + wind.z * p.drag) * dt;
        p.y -= p.fall * (0.45 + 0.9 * s * s) * dt;
        p.rz = s * 0.9;
        p.rx += p.spinX * dt;
        p.ry += p.spinY * dt;
        const r2 = p.x * p.x + p.z * p.z;
        if (p.y <= 0.04 && r2 < LAND_R2) {
          // touch down: lie flat on the grass for a few seconds, then shrink away
          p.landed = true; p.y = 0.035; p.timer = rand(2.5, 4.5);
          p.rx = -Math.PI / 2; p.rz = 0;
        } else if (p.y < WX_FLOOR || r2 > 900) {
          this.kill(i); continue;
        }
      } else {
        p.timer -= dt;
        if (p.timer <= 0) { this.kill(i); continue; }
      }
    }
    // Upload instance transforms & colours for live leaves only.
    for (let i = 0; i < this.count; i++) {
      const p = this.p[i];
      const fadeIn = Math.min(1, p.life * 3);
      const fadeOut = p.landed ? Math.min(1, p.timer / 0.8) : 1;
      this._e.set(p.rx, p.ry, p.rz);
      this._q.setFromEuler(this._e);
      this._v.set(p.x, p.y, p.z);
      this._s.setScalar(p.scale * fadeIn * fadeOut);
      this._m.compose(this._v, this._q, this._s);
      this.mesh.setMatrixAt(i, this._m);
      this.mesh.setColorAt(i, this.palette[p.col]);
    }
    this.mesh.count = this.count;
    this.mesh.instanceMatrix.updateRange.count = this.count * 16;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor.updateRange.count = this.count * 3;
    this.mesh.instanceColor.needsUpdate = true;
    this.mesh.visible = this.count > 0;
  }
}

/* ======================================================================= */
class RainSystem {
  constructor(parent, max) {
    this.max = max;
    this.count = 0;
    this.head = new Float32Array(max * 3);
    this.speed = new Float32Array(max);
    this.verts = new Float32Array(max * 6);       // 2 vertices per streak
    const g = new THREE.BufferGeometry();
    this.attr = new THREE.BufferAttribute(this.verts, 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.attr);
    g.setDrawRange(0, 0);
    this.material = new THREE.LineBasicMaterial({ color: 0xcfe4f5, transparent: true, opacity: 0.5, depthWrite: false });
    this.lines = new THREE.LineSegments(g, this.material);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 5;
    parent.add(this.lines);
  }

  spawn(fill) {
    if (this.count >= this.max) return;
    const i = this.count++;
    const a = rand(0, TAU), r = Math.sqrt(rng()) * WX_RADIUS;
    this.head[i * 3] = Math.cos(a) * r;
    this.head[i * 3 + 1] = fill ? rand(0, WX_TOP) : rand(WX_TOP - 1, WX_TOP + 3);
    this.head[i * 3 + 2] = Math.sin(a) * r;
    this.speed[i] = rand(13, 18);
  }

  kill(i) {
    const last = --this.count;
    if (i === last) return;
    this.head[i * 3] = this.head[last * 3];
    this.head[i * 3 + 1] = this.head[last * 3 + 1];
    this.head[i * 3 + 2] = this.head[last * 3 + 2];
    this.speed[i] = this.speed[last];
  }

  update(dt, wind, target) {
    const deficit = target - this.count;
    if (deficit > 0) {
      const n = Math.min(deficit, Math.ceil(500 * dt));
      const fill = this.count < target * 0.4;
      for (let k = 0; k < n; k++) this.spawn(fill);
    }
    // Drizzle: fast, straight fall slanted by the wind. Each streak's tail is
    // placed along the velocity vector so the slant always matches the motion.
    const wx = wind.x * 1.6, wz = wind.z * 1.6;
    for (let i = this.count - 1; i >= 0; i--) {
      const o = i * 3;
      const v = this.speed[i];
      this.head[o] += wx * dt;
      this.head[o + 1] -= v * dt;
      this.head[o + 2] += wz * dt;
      const x = this.head[o], y = this.head[o + 1], z = this.head[o + 2];
      if ((y < 0.05 && x * x + z * z < LAND_R2) || y < WX_FLOOR) { this.kill(i); continue; }
    }
    for (let i = 0; i < this.count; i++) {
      const o = i * 3, w = i * 6;
      const k = 0.045;                      // streak length = velocity × 45 ms
      this.verts[w] = this.head[o];
      this.verts[w + 1] = this.head[o + 1];
      this.verts[w + 2] = this.head[o + 2];
      this.verts[w + 3] = this.head[o] - wx * k;
      this.verts[w + 4] = this.head[o + 1] + this.speed[i] * k;
      this.verts[w + 5] = this.head[o + 2] - wz * k;
    }
    this.attr.updateRange.count = this.count * 6;
    this.attr.needsUpdate = true;
    this.lines.geometry.setDrawRange(0, this.count * 2);
    this.lines.visible = this.count > 0;
  }
}

/* ======================================================================= */
class FireflySystem {
  constructor(parent, count) {
    this.count = count;
    this.pos = new Float32Array(count * 3);
    this.size = new Float32Array(count);
    this.alpha = new Float32Array(count);
    this.data = [];
    for (let i = 0; i < count; i++) {
      const a = rand(0, TAU), r = Math.sqrt(rng()) * 14;
      this.data.push({ cx: Math.cos(a) * r, cz: Math.sin(a) * r, cy: rand(0.4, 3.0), ph: rand(0, TAU), sp: rand(0.3, 0.8), rad: rand(0.4, 1.4), blink: rand(1.5, 3.5) });
      this.size[i] = rand(0.18, 0.32);
    }
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos);
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    g.setAttribute('aAlpha', this.aAlpha);
    this.material = makePointMaterial(Tex.dot(), true);
    this.material.uniforms.uColor.value.set(0xd8ff6a);
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
    parent.add(this.points);
    this.active = 0;
  }

  update(dt, time, amount) {
    this.points.visible = amount > 0.01;
    this.active = this.points.visible ? Math.round(this.count * Math.min(1, amount * 1.5)) : 0;
    if (!this.points.visible) return;
    this.material.uniforms.uOpacity.value = amount;
    // Lissajous wandering around a home point + independent blink cycles.
    for (let i = 0; i < this.count; i++) {
      const d = this.data[i];
      const t = time * d.sp + d.ph;
      this.pos[i * 3] = d.cx + Math.sin(t) * d.rad;
      this.pos[i * 3 + 1] = d.cy + Math.sin(t * 1.7) * 0.4;
      this.pos[i * 3 + 2] = d.cz + Math.cos(t * 0.8) * d.rad;
      this.alpha[i] = Math.pow(0.5 + 0.5 * Math.sin(time * d.blink + d.ph), 3);
    }
    this.aPos.needsUpdate = true;
    this.aAlpha.needsUpdate = true;
  }
}

/* ======================================================================= */
class MistSystem {
  constructor(parent, count) {
    this.sprites = [];
    this.material = new THREE.SpriteMaterial({ map: Tex.mist(), color: 0xffffff, transparent: true, opacity: 0, depthWrite: false });
    for (let i = 0; i < count; i++) {
      const s = new THREE.Sprite(this.material);
      const a = (i / count) * TAU, r = rand(5, 15);
      s.userData = { a, r, h: rand(0.6, 2.6), sp: rand(0.02, 0.05) * (i % 2 ? 1 : -1), sc: rand(9, 15) };
      s.scale.set(s.userData.sc, s.userData.sc * 0.45, 1);
      s.renderOrder = 7;
      parent.add(s);
      this.sprites.push(s);
    }
  }

  update(dt, amount, color) {
    const vis = amount > 0.01;
    this.material.opacity = amount;
    this.material.color.copy(color);
    for (const s of this.sprites) {
      s.visible = vis;
      if (!vis) continue;
      const u = s.userData;
      u.a += u.sp * dt;
      s.position.set(Math.cos(u.a) * u.r, u.h, Math.sin(u.a) * u.r);
    }
  }
}

/* ======================================================================= */
class WeatherSystem {
  constructor(parent, canopies) {
    this.budget = { snow: 2600, leaves: 520, rain: 900 };
    this.quality = 1;
    this.wind = new WindField();
    this.snow = new SnowSystem(parent, this.budget.snow);
    this.leaves = new LeafSystem(parent, this.budget.leaves, canopies);
    this.rain = new RainSystem(parent, this.budget.rain);
    this.fireflies = new FireflySystem(parent, 130);
    this.mist = new MistSystem(parent, 12);
  }

  /** Point sprites need the projection scale to convert world size → pixels. */
  setViewport(heightPx, fovDeg) {
    const scale = heightPx / (2 * Math.tan((fovDeg * DEG) / 2));
    this.snow.material.uniforms.uScale.value = scale;
    this.fireflies.material.uniforms.uScale.value = scale;
  }

  get counts() {
    return { snow: this.snow.count, leaves: this.leaves.count, rain: this.rain.count, fireflies: this.fireflies.active };
  }
  get total() { const c = this.counts; return c.snow + c.leaves + c.rain + c.fireflies; }

  update(dt, time, S, env) {
    this.wind.update(time, S);
    const q = this.quality;
    // Spring showers come and go (humid, never constant).
    const shower = smoothstep(-0.3, 0.6, Math.sin(time * 0.21) * 0.6 + Math.sin(time * 0.53) * 0.4);
    const snowT = Math.floor(this.budget.snow * S.snow * q);
    const leafT = Math.floor(this.budget.leaves * S.leaves * q);
    const rainT = Math.floor(this.budget.rain * S.rain * shower * q);

    this.snow.update(dt, this.wind, snowT);
    this.snow.material.uniforms.uOpacity.value = smoothstep(0, 0.3, S.snow) * 0.95;
    this.snow.material.uniforms.uColor.value.copy(env.particleTint);

    this.leaves.update(dt, this.wind, leafT);

    this.rain.update(dt, this.wind, rainT);
    this.rain.material.opacity = 0.5 * smoothstep(0, 0.3, S.rain);
    this.rain.material.color.copy(env.particleTint).multiplyScalar(0.85);

    // Fireflies: summer nights (a few in spring).
    this.fireflies.update(dt, time, S.fireflies * smoothstep(0.35, 0.9, 1 - env.daylight));

    // Low mist: spring humidity, thickest around dawn / early morning.
    const mist = S.mist * (0.22 + 0.4 * env.morning) * (0.6 + 0.4 * env.daylight);
    this.mist.update(dt, mist, env.mistColor);
  }
}
