'use strict';
/* =========================================================================
 * sky.js — everything above (and below) the island:
 *   SkyDome   gradient shader sphere (zenith / horizon / haze / sun glow)
 *   Celestial sun + moon discs with additive halos, orbiting with time
 *   Stars     two point layers that fade in at night and twinkle
 *   Clouds    cartoon puff clouds — ONE InstancedMesh for all puffs
 *   Rainbow   spring-only arc rendered with a tiny procedural shader
 * ========================================================================= */

class SkyDome {
  constructor(scene) {
    this.uniforms = {
      uTop: { value: new THREE.Color() },
      uBottom: { value: new THREE.Color() },
      uHaze: { value: new THREE.Color() },
      uHazeAmt: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunCol: { value: new THREE.Color() },
      uSunGlow: { value: 0 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: /* glsl */`
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uTop; uniform vec3 uBottom; uniform vec3 uHaze;
        uniform float uHazeAmt; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform float uSunGlow;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          // zenith ↔ horizon gradient
          vec3 col = mix(uBottom, uTop, smoothstep(-0.05, 0.6, h));
          // below the horizon (the island floats, so we see it) fade to a softer tone
          col = mix(col, mix(uBottom, uTop, 0.35), smoothstep(0.0, -0.7, h));
          // seasonal humidity / haze, strongest near the horizon
          col = mix(col, uHaze, uHazeAmt * (1.0 - 0.6 * smoothstep(-0.2, 0.8, h)));
          // sun glow (tight core + broad warm bloom)
          float s = max(dot(d, normalize(uSunDir)), 0.0);
          col += uSunCol * (pow(s, 24.0) * 0.6 + pow(s, 4.0) * 0.16) * uSunGlow;
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(600, 32, 20), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    scene.add(this.mesh);
  }

  update(camera, top, bottom, haze, hazeAmt, sunDir, sunCol, glow) {
    this.mesh.position.copy(camera.position);   // sky always centred on the viewer
    const u = this.uniforms;
    u.uTop.value.copy(top);
    u.uBottom.value.copy(bottom);
    u.uHaze.value.copy(haze);
    u.uHazeAmt.value = hazeAmt;
    u.uSunDir.value.copy(sunDir);
    u.uSunCol.value.copy(sunCol);
    u.uSunGlow.value = glow;
  }
}

class Celestial {
  constructor(scene) {
    this.dist = 260;
    this.sun = new THREE.Mesh(new THREE.SphereGeometry(9, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0xfff3b8, fog: false }));
    this.sunHalo = makeHalo(0xffcf70, 95, this.sun, 0.8);
    this.moon = new THREE.Mesh(new THREE.SphereGeometry(6, 24, 16),
      new THREE.MeshBasicMaterial({ map: Tex.moon(), fog: false }));
    this.moonHalo = makeHalo(0x9fb4ff, 55, this.moon, 0.5);
    [this.sun, this.moon].forEach((m) => { m.renderOrder = -5; scene.add(m); });
    this._c = new THREE.Color();
  }

  update(dn, S) {
    this.sun.position.copy(dn.sunDir).multiplyScalar(this.dist);
    this.moon.position.copy(dn.moonDir).multiplyScalar(this.dist);
    this.moon.lookAt(0, 0, 0);
    this.sun.visible = dn.sunElev > -0.2;
    this.moon.visible = dn.moonElev > -0.2;
    // Sun turns orange/red near the horizon; summer makes it bigger & hotter.
    const low = 1 - smoothstep(0.0, 0.45, dn.sunElev);
    this.sun.material.color.setRGB(1, lerp(0.95, 0.62, low), lerp(0.75, 0.38, low));
    const heat = 1 + S.heat * 0.35;
    this.sun.scale.setScalar(heat * (1 + low * 0.25));
    this.sunHalo.material.color.copy(this.sun.material.color);
    this.sunHalo.material.opacity = smoothstep(-0.15, 0.05, dn.sunElev) * (0.55 + S.heat * 0.35) * (1 - S.hazeAmt * 0.6);
    this.moonHalo.material.opacity = smoothstep(-0.1, 0.15, dn.moonElev) * 0.55 * (1 - S.hazeAmt * 0.5);
  }
}

class Stars {
  constructor(scene) {
    const make = (count, size, map) => {
      const pos = new Float32Array(count * 3);
      const r2 = makeRng(count + 3);
      for (let i = 0; i < count; i++) {
        // uniform on the upper ~60% of a sphere
        const y = -0.15 + r2() * 1.15;
        const a = r2() * TAU;
        const r = Math.sqrt(Math.max(0, 1 - y * y));
        pos.set([Math.cos(a) * r * 500, y * 500, Math.sin(a) * r * 500], i * 3);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const m = new THREE.PointsMaterial({
        size, map, sizeAttenuation: false, transparent: true, opacity: 0,
        depthWrite: false, fog: false, color: 0xfff8e8,
      });
      const p = new THREE.Points(g, m);
      p.frustumCulled = false;
      p.renderOrder = -8;
      return p;
    };
    this.group = new THREE.Group();
    this.small = make(650, 1.6, null);
    this.big = make(90, 5.5, Tex.dot());
    this.group.add(this.small, this.big);
    scene.add(this.group);
  }

  update(dt, time, camera, amount) {
    this.group.position.copy(camera.position);
    this.group.rotation.y += dt * 0.01;
    this.group.visible = amount > 0.01;
    this.small.material.opacity = amount * 0.85;
    // gentle twinkle on the bright layer
    this.big.material.opacity = amount * (0.75 + 0.25 * Math.sin(time * 3.1));
  }
}

class Clouds {
  constructor(scene, count = 12) {
    const geo = facet(new THREE.IcosahedronGeometry(1, 1));
    this.mat = Mats.toon(0xffffff, { emissive: 0x000000 });
    this.clouds = [];
    let total = 0;
    for (let i = 0; i < count; i++) {
      const low = i % 4 === 3;                          // some clouds drift BELOW the island
      const c = {
        angle: (i / count) * TAU + rand(-0.2, 0.2),
        radius: rand(25, 40),
        height: low ? rand(-17, -10) : rand(3, 15),
        speed: rand(0.012, 0.03),
        bobPhase: rand(0, TAU),
        scale: rand(1.1, 2.0),
        puffs: [],
      };
      const n = randInt(4, 6);
      for (let k = 0; k < n; k++) {
        const t = n === 1 ? 0 : k / (n - 1) - 0.5;
        c.puffs.push({
          x: t * 3.6 + rand(-0.3, 0.3),
          y: (1 - Math.abs(t) * 1.6) * 0.6 + rand(-0.1, 0.25),
          z: rand(-0.6, 0.6),
          s: (1.25 - Math.abs(t)) * rand(0.9, 1.25),
        });
      }
      total += n;
      this.clouds.push(c);
    }
    this.mesh = new THREE.InstancedMesh(geo, this.mat, total);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);

    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._yAxis = new THREE.Vector3(0, 1, 0);
  }

  update(dt, time, color, windSpeed) {
    let idx = 0;
    for (const c of this.clouds) {
      c.angle += c.speed * dt * (0.6 + windSpeed * 0.6);
      const cx = Math.cos(c.angle) * c.radius;
      const cz = Math.sin(c.angle) * c.radius;
      const cy = c.height + Math.sin(time * 0.4 + c.bobPhase) * 0.4;
      this._q.setFromAxisAngle(this._yAxis, -c.angle + Math.PI / 2);   // long side follows the orbit
      for (const p of c.puffs) {
        this._p.set(p.x * c.scale, p.y * c.scale, p.z * c.scale).applyQuaternion(this._q);
        this._p.x += cx; this._p.y += cy; this._p.z += cz;
        const s = p.s * c.scale;
        this._s.set(s, s * 0.82, s);
        this._m.compose(this._p, this._q, this._s);
        this.mesh.setMatrixAt(idx++, this._m);
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mat.color.copy(color);
    this.mat.emissive.copy(color).multiplyScalar(0.32);   // keeps clouds soft & bright
  }
}

class Rainbow {
  constructor(scene) {
    this.uniforms = { uOpacity: { value: 0 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */`
        varying vec2 vPos;
        void main() { vPos = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`
        uniform float uOpacity; varying vec2 vPos;
        vec3 hue(float h) {
          vec3 p = abs(fract(vec3(h) + vec3(1.0, 2.0/3.0, 1.0/3.0)) * 6.0 - 3.0);
          return clamp(p - 1.0, 0.0, 1.0);
        }
        void main() {
          float t = (length(vPos) - 40.0) / 7.0;              // 0 inner (violet) → 1 outer (red)
          vec3 c = mix(vec3(1.0), hue((1.0 - t) * 0.78), 0.8);
          float a = uOpacity * sin(clamp(t, 0.0, 1.0) * 3.14159) * smoothstep(0.0, 12.0, vPos.y);
          gl_FragColor = vec4(c, a);
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.RingGeometry(40, 47, 96, 1, 0, Math.PI), mat);
    this.mesh.renderOrder = -4;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    this._d = new THREE.Vector3();
  }

  /** Like a real rainbow, it always sits on the far side from the viewer. */
  update(opacity, camera, target) {
    this.uniforms.uOpacity.value = opacity;
    this.mesh.visible = opacity > 0.005;
    if (!this.mesh.visible) return;
    const d = this._d.set(camera.position.x - target.x, 0, camera.position.z - target.z).normalize();
    this.mesh.position.set(target.x - d.x * 52 + d.z * 8, -12, target.z - d.z * 52 - d.x * 8);
    this.mesh.lookAt(camera.position.x, -12, camera.position.z);
  }
}
