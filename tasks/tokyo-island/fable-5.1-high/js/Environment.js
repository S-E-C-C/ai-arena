/* global THREE, Utils */
/**
 * Environment — scene lighting, drifting cartoon clouds and distant mountains.
 */

/** Hemisphere + sun + moon directional lights, and the scene fog. */
class Lighting {
  constructor(scene, quality) {
    const shadowSize = quality === 'high' ? 2048 : 1024;

    this.hemi = new THREE.HemisphereLight(0xcfe8ff, 0x8fb07a, 0.8);
    scene.add(this.hemi);

    this.sun = this._makeDirectional(0xffffff, 1.5, shadowSize);
    this.moon = this._makeDirectional(0xa9bcff, 0, Math.min(shadowSize, 1024));
    scene.add(this.sun, this.sun.target, this.moon, this.moon.target);

    this.fog = new THREE.Fog(0xc6e4fb, 45, 180);
    scene.fog = this.fog;
  }

  _makeDirectional(color, intensity, shadowSize) {
    const light = new THREE.DirectionalLight(color, intensity);
    light.castShadow = true;
    light.shadow.mapSize.set(shadowSize, shadowSize);
    const cam = light.shadow.camera;
    cam.left = -26; cam.right = 26; cam.top = 26; cam.bottom = -26;
    cam.near = 10; cam.far = 160;
    light.shadow.bias = -0.0004;
    light.shadow.normalBias = 0.03;
    light.target.position.set(0, 0, 0);
    return light;
  }

  /**
   * Apply cycle state. Only the light that actually contributes casts shadows,
   * so we never pay for two shadow passes except for a brief twilight overlap.
   */
  apply(state) {
    this.sun.position.copy(state.sunDir).multiplyScalar(70);
    this.sun.color.copy(state.sunColor);
    this.sun.intensity = state.sunIntensity;
    this.sun.castShadow = state.sunIntensity > 0.03;

    this.moon.position.copy(state.moonDir).multiplyScalar(70);
    this.moon.intensity = state.moonIntensity;
    this.moon.castShadow = state.moonIntensity > 0.03;

    this.hemi.color.copy(state.hemiSky);
    this.hemi.groundColor.copy(state.hemiGround);
    this.hemi.intensity = state.hemiIntensity;

    this.fog.color.copy(state.fog);
    this.fog.near = state.fogNear;
    this.fog.far = state.fogFar;
  }
}

/** Puffy low-poly clouds that slowly orbit the island and bob. */
class Clouds {
  constructor(scene, count) {
    this.material = Utils.toon(0xffffff);
    this.items = [];
    for (let i = 0; i < count; i++) {
      const cloud = new THREE.Group();
      const puffs = 3 + Math.floor(Math.random() * 3);
      let x = 0;
      for (let p = 0; p < puffs; p++) {
        const r = Utils.rand(1.1, 2.4);
        const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), this.material);
        puff.position.set(x, Utils.rand(-0.3, 0.4) * (p === 0 || p === puffs - 1 ? 0.5 : 1), Utils.rand(-0.6, 0.6));
        puff.scale.y = 0.62;
        cloud.add(puff);
        x += r * 1.25;
      }
      // center the cloud on its puffs
      cloud.children.forEach((c) => { c.position.x -= x / 2; });
      cloud.scale.setScalar(Utils.rand(1.0, 2.2));

      const belowIsland = i < 2; // a couple of clouds drift under the island
      cloud.userData = {
        radius: belowIsland ? Utils.rand(10, 20) : Utils.rand(26, 70),
        angle: (i / count) * Math.PI * 2 + Utils.rand(-0.3, 0.3),
        speed: Utils.rand(0.015, 0.045) * (Math.random() < 0.5 ? 1 : -1),
        y: belowIsland ? Utils.rand(-18, -14) : Utils.rand(-6, 12),
        phase: Math.random() * Math.PI * 2
      };
      scene.add(cloud);
      this.items.push(cloud);
    }
  }

  update(dt, time, state) {
    this.material.color.copy(state.cloudColor);
    for (const cloud of this.items) {
      const d = cloud.userData;
      d.angle += d.speed * dt;
      cloud.position.set(
        Math.cos(d.angle) * d.radius,
        d.y + Math.sin(time * 0.4 + d.phase) * 0.6,
        Math.sin(d.angle) * d.radius
      );
      cloud.rotation.y = -d.angle;
    }
  }
}

/** Ring of low-poly mountains far below / behind the island (fog fades them into the sky). */
class Mountains {
  constructor(scene) {
    this.group = new THREE.Group();
    const palette = [0x5a6f9e, 0x6478ab, 0x4f6494, 0x6b7fb5];
    const snow = Utils.toon(0xf4f7ff);
    const count = 16;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Utils.rand(-0.12, 0.12);
      const radius = Utils.rand(95, 150);
      const height = Utils.rand(28, 60);
      const base = Utils.rand(16, 30);
      const mat = Utils.toon(Utils.pick(palette));
      const cone = new THREE.Mesh(new THREE.ConeGeometry(base, height, 7, 1), mat);
      cone.position.set(Math.cos(angle) * radius, -48 + height / 2, Math.sin(angle) * radius);
      cone.rotation.y = Math.random() * Math.PI;
      this.group.add(cone);
      if (height > 42) {
        const cap = new THREE.Mesh(new THREE.ConeGeometry(base * 0.33, height * 0.33, 7, 1), snow);
        cap.position.copy(cone.position);
        cap.position.y = -48 + height - (height * 0.33) / 2 + 0.05;
        cap.rotation.y = cone.rotation.y;
        this.group.add(cap);
      }
    }
    scene.add(this.group);
  }
}

window.Lighting = Lighting;
window.Clouds = Clouds;
window.Mountains = Mountains;
