/* ==========================================================================
 * environment.js — Clouds (drifting toon clouds on orbits around the island)
 * and a hot-air Balloon. Both are lit by the scene lights, so they darken at
 * night and warm up at sunset without any extra code.
 * ======================================================================== */
(function () {
  'use strict';
  const LI = window.LI, U = LI.Utils;

  class Clouds {
    constructor(scene) {
      this.mat = U.toon(0xffffff);
      this.group = new THREE.Group();
      scene.add(this.group);
      const geo = new THREE.SphereGeometry(1, 12, 9);
      const rand = U.rng(99);
      this.items = [];
      // [count, rMin, rMax, yMin, yMax, scale]
      const layers = [[9, 38, 62, 2, 20, 1], [5, 17, 24, 17, 24, 0.8], [4, 19, 28, -17, -9, 0.9]];
      for (let l = 0; l < layers.length; l++) {
        const L = layers[l];
        for (let i = 0; i < L[0]; i++) {
          const cloud = new THREE.Group();
          const s = (1.4 + rand() * 1.7) * L[5], parts = 4 + Math.floor(rand() * 3);
          for (let p = 0; p < parts; p++) {
            const m = new THREE.Mesh(geo, this.mat);
            m.position.set((p - parts / 2) * 1.25 * s, rand() * 0.5 * s, (rand() - 0.5) * s);
            m.scale.set((1.0 + rand() * 0.7) * s, (0.75 + rand() * 0.45) * s, (0.9 + rand() * 0.6) * s);
            cloud.add(m);
          }
          this.group.add(cloud);
          this.items.push({
            g: cloud, ang: rand() * Math.PI * 2, r: L[1] + rand() * (L[2] - L[1]),
            y: L[3] + rand() * (L[4] - L[3]), sp: (0.008 + rand() * 0.014) * (rand() < 0.5 ? 1 : -1), ph: rand() * 6.28
          });
        }
      }
    }

    update(dt, t, color) {
      this.mat.color.copy(color);
      for (let i = 0; i < this.items.length; i++) {
        const c = this.items[i];
        c.ang += c.sp * dt;
        c.g.position.set(Math.cos(c.ang) * c.r, c.y + Math.sin(t * 0.3 + c.ph) * 0.4, Math.sin(c.ang) * c.r);
        c.g.rotation.y = -c.ang;
      }
    }
  }
  LI.Clouds = Clouds;

  class Balloon {
    constructor(scene) {
      const g = (this.group = new THREE.Group());
      const geo = new THREE.SphereGeometry(1.15, 18, 14);
      const pos = geo.attributes.position, cols = new Float32Array(pos.count * 3);
      const palette = [new THREE.Color(0xe5383b), new THREE.Color(0xfff1d0), new THREE.Color(0x2f7fd0), new THREE.Color(0xfff1d0)];
      for (let i = 0; i < pos.count; i++) {
        const a = Math.atan2(pos.getZ(i), pos.getX(i)) + Math.PI;
        const c = palette[Math.floor((a / (Math.PI * 2)) * 12) % 4];
        cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      const env = new THREE.Mesh(geo, U.toon(0xffffff, { vertexColors: true }));
      env.scale.y = 1.2;
      env.castShadow = true;
      g.add(env);
      const wood = U.toon(0x9a6a3c);
      g.add(U.box(0.55, 0.4, 0.55, wood, 0, -2.15, 0));
      const rope = U.toon(0x4a3a2a);
      [[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(function (c) {
        g.add(U.strut(new THREE.Vector3(c[0] * 0.25, -1.95, c[1] * 0.25), new THREE.Vector3(c[0] * 0.7, -1.0, c[1] * 0.7), 0.012, rope, 4));
      });
      g.scale.setScalar(1.15);
      scene.add(g);
      this.ang = 1.2;
    }
    update(dt, t) {
      this.ang += dt * 0.055;
      this.group.position.set(Math.cos(this.ang) * 20, 15.5 + Math.sin(t * 0.6) * 0.7, Math.sin(this.ang) * 20);
      this.group.rotation.y = -this.ang;
      this.group.rotation.z = Math.sin(t * 0.8) * 0.05;
    }
  }
  LI.Balloon = Balloon;
})();
