'use strict';
/* ==========================================================================
 * environment.js — sky dome, stars, sun & moon, clouds, distant mountains
 *
 * SkyDome / StarField / CelestialBodies live in one group that follows the
 * camera each frame, so they behave as if infinitely far away.
 * ========================================================================== */

class SkyDome {
  constructor() {
    this.uniforms = {
      topColor: { value: new THREE.Color(0x2e8bff) },
      horizonColor: { value: new THREE.Color(0xbfe8ff) },
      bottomColor: { value: new THREE.Color(0xbfe8ff) },
      glowColor: { value: new THREE.Color(0xffe0a0) },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      glowAmount: { value: 0 }
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: [
        'varying vec3 vDir;',
        'void main(){',
        '  vDir = normalize(position);',
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '}'
      ].join('\n'),
      fragmentShader: [
        'uniform vec3 topColor; uniform vec3 horizonColor; uniform vec3 bottomColor;',
        'uniform vec3 glowColor; uniform vec3 sunDir; uniform float glowAmount;',
        'varying vec3 vDir;',
        'void main(){',
        '  vec3 dir = normalize(vDir);',
        '  float h = dir.y;',
        '  // zenith -> horizon gradient (pow keeps a bright band near the horizon)',
        '  vec3 col = mix(horizonColor, topColor, pow(smoothstep(0.0, 0.7, h), 0.75));',
        '  // below the horizon fade into the "cloud sea" colour',
        '  col = mix(col, bottomColor, smoothstep(0.0, -0.35, h));',
        '  // sun glow: wide soft halo + tight core, tinted by the current sun colour',
        '  float d = max(dot(dir, normalize(sunDir)), 0.0);',
        '  col += glowColor * (pow(d, 4.0) * 0.38 + pow(d, 48.0) * 0.55) * glowAmount;',
        '  gl_FragColor = vec4(col, 1.0);',
        '}'
      ].join('\n')
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 18), mat);
    this.mesh.renderOrder = -100;
    this.mesh.frustumCulled = false;
  }
}

class StarField {
  constructor(count) {
    const rng = makeRng(31337);
    const pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
    const tints = [new THREE.Color(0xffffff), new THREE.Color(0xbfd4ff), new THREE.Color(0xffe6b0)];
    for (let i = 0; i < count; i++) {
      // uniform on the upper hemisphere (slightly below the horizon too)
      const y = rng() * 1.05 - 0.05, a = rng() * TAU, r = Math.sqrt(1 - Math.min(1, y * y));
      pos[i * 3] = Math.cos(a) * r * 350;
      pos[i * 3 + 1] = y * 350;
      pos[i * 3 + 2] = Math.sin(a) * r * 350;
      const c = tints[(rng() * 3) | 0], b = 0.5 + rng() * 0.5;
      col[i * 3] = c.r * b; col[i * 3 + 1] = c.g * b; col[i * 3 + 2] = c.b * b;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.material = new THREE.PointsMaterial({
      size: 2.2, sizeAttenuation: false, vertexColors: true, transparent: true,
      opacity: 0, depthWrite: false, fog: false
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
  }
  update(t, amount) {
    this.material.opacity = amount * (0.82 + 0.18 * Math.sin(t * 2.3));
    this.points.visible = amount > 0.01;
  }
}

/** Sun + moon: camera-facing sprites (disc + additive halo). */
class CelestialBodies {
  constructor() {
    this.group = new THREE.Group();
    this.distance = 150;
    const mk = (map, scale, additive) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({
        map: map, transparent: true, depthWrite: false, fog: false,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending
      }));
      s.scale.setScalar(scale);
      this.group.add(s);
      return s;
    };
    this.sunHalo = mk(getGlowTexture(), 95, true);
    this.sunDisc = mk(CelestialBodies._disc('#fffbe0', '#ffe9a0', false), 17, false);
    this.moonHalo = mk(getGlowTexture(), 60, true);
    this.moonHalo.material.color.set(0x8fb0ff);
    this.moon = mk(CelestialBodies._disc('#fbf7e6', '#e8e2c8', true), 15, false);
    this.sunDir = new THREE.Vector3();
    this.moonDir = new THREE.Vector3();
    this._white = new THREE.Color(0xffffff); // scratch colour (avoids per-frame allocation)
  }

  static _disc(inner, outer, craters) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(54, 54, 8, 64, 64, 60);
    grad.addColorStop(0, inner);
    grad.addColorStop(1, outer);
    g.fillStyle = grad;
    g.beginPath(); g.arc(64, 64, 60, 0, TAU); g.fill();
    if (craters) {
      g.fillStyle = 'rgba(160,150,120,0.35)';
      [[44, 46, 13], [78, 40, 9], [84, 80, 15], [50, 88, 8], [66, 64, 6], [30, 70, 6]].forEach(([x, y, r]) => {
        g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
      });
    }
    return new THREE.CanvasTexture(c);
  }

  /** @param {THREE.Vector3} sunDir unit vector toward the sun */
  update(sunDir, sunColor, sunElev) {
    this.sunDir.copy(sunDir);
    this.moonDir.copy(sunDir).negate();
    this.sunDisc.position.copy(this.sunDir).multiplyScalar(this.distance);
    this.sunHalo.position.copy(this.sunDisc.position);
    this.moon.position.copy(this.moonDir).multiplyScalar(this.distance);
    this.moonHalo.position.copy(this.moon.position);

    const sunVis = smoothstep(-0.16, -0.02, sunElev);
    const moonVis = smoothstep(-0.16, -0.02, -sunElev);
    this.sunDisc.material.color.copy(sunColor).lerp(this._white, 0.35);
    this.sunDisc.material.opacity = sunVis;
    this.sunHalo.material.color.copy(sunColor);
    this.sunHalo.material.opacity = sunVis * 0.85;
    this.sunDisc.visible = this.sunHalo.visible = sunVis > 0.003;
    this.moon.material.opacity = moonVis;
    this.moonHalo.material.opacity = moonVis * 0.55;
    this.moon.visible = this.moonHalo.visible = moonVis > 0.003;
  }
}

/** Drifting toon clouds (few shared merged geometries, orbit the island). */
class CloudLayer {
  constructor() {
    this.group = new THREE.Group();
    this.clouds = [];
    const rng = makeRng(4242);
    this.material = toon(0xffffff, { emissive: 0x223355, emissiveIntensity: 0.12 });

    // 3 cloud shapes built from merged spheres; reused by all instances.
    const shapes = [];
    for (let v = 0; v < 3; v++) {
      const parts = [];
      const nb = 5 + v;
      for (let i = 0; i < nb; i++) {
        const k = i / (nb - 1) - 0.5;
        const r = 0.8 + rng() * 0.5 - Math.abs(k) * 0.5;
        parts.push(xform(new THREE.SphereGeometry(1, 12, 9), k * 3.6, (rng() - 0.3) * 0.6 + (1 - Math.abs(k) * 2) * 0.35, (rng() - 0.5) * 1.0, 0, 0, 0, r, r * 0.78, r));
      }
      shapes.push(mergeGeoms(parts));
    }

    const add = (radius, y, scale, flat) => {
      const m = new THREE.Mesh(shapes[(rng() * 3) | 0], this.material);
      m.scale.set(scale, scale * (flat ? 0.55 : 1), scale * (flat ? 1.4 : 1));
      this.group.add(m);
      this.clouds.push({
        mesh: m, angle: rng() * TAU, radius: radius, y: y, speed: (0.006 + rng() * 0.014), bob: rng() * TAU,
        spin: rng() * TAU
      });
    };
    // Mid-air clouds beyond the camera orbit (so they never block the island)
    for (let i = 0; i < 9; i++) add(56 + rng() * 34, -4 + rng() * 22, 5 + rng() * 4, false);
    // "Sea of clouds" far below
    for (let i = 0; i < 20; i++) add(14 + rng() * 90, -30 + rng() * 6, 9 + rng() * 8, true);
    this.update(0, 0);
  }

  update(dt, t) {
    for (const c of this.clouds) {
      c.angle += c.speed * dt;
      c.mesh.position.set(Math.cos(c.angle) * c.radius, c.y + Math.sin(t * 0.2 + c.bob) * 0.5, Math.sin(c.angle) * c.radius);
      c.mesh.rotation.y = c.spin - c.angle;
    }
  }
}

/** Ring of faceted blue mountains rising out of the cloud sea (far parallax). */
class DistantMountains {
  constructor() {
    this.group = new THREE.Group();
    const rng = makeRng(808);
    const cols = [0x6f93cf, 0x7f9fd8, 0x5f84c0, 0x8aa6dc].map((c) => toon(c));
    const snow = toon(0xffffff);
    const N = 18;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU + rng() * 0.2;
      const rad = 120 + rng() * 25;
      const h = 60 + rng() * 34, r = 20 + rng() * 14;
      const tipY = -4 + rng() * 14;
      const geo = flatShade(new THREE.ConeGeometry(r, h, 6, 1));
      const m = new THREE.Mesh(geo, cols[i % cols.length]);
      m.position.set(Math.cos(a) * rad, tipY - h / 2, Math.sin(a) * rad);
      m.rotation.y = rng() * TAU;
      this.group.add(m);
      // snow tip
      const sh = h * 0.2;
      const cap = new THREE.Mesh(flatShade(new THREE.ConeGeometry(r * 0.2 * 1.03, sh, 6, 1)), snow);
      cap.position.set(m.position.x, tipY - sh / 2 + 0.2, m.position.z);
      cap.rotation.y = m.rotation.y;
      this.group.add(cap);
    }
  }
}
