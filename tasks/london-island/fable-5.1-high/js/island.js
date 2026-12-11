/* global THREE, Utils */
'use strict';

/** World layout shared by Island and Landmarks (all coordinates are island-local, y = 0 is grass level). */
const LAYOUT = {
  islandRadius: 24,
  river: {
    // Thames path (x, z) — enters at the west rim, bends south of the Eye, exits east
    points: [[-24.5, 8], [-18, 8.2], [-12, 8], [-5, 9.5], [2, 10.2], [8, 9], [14, 5.5], [20, 1.5], [24.3, -1.6]],
    width: 5
  },
  ring: { cx: 0, cz: -5, r: 10, halfWidth: 0.8 },  // circular road around Westminster
  bigBen: { x: 1.5, z: -5 },
  parliament: { x: -3.3, z: -5 },
  eye: { x: 10, z: 12 },
  bridge: { x: -13, zCenter: 8, span: 6.8 },
  stPauls: { x: 11, z: -15 },
  phoneBox: { x: 4.6, z: -0.5 },
  houses: [
    [-16, -8], [-19, -3], [-15, -13], [-8, -16], [-1, -19], [6, -19], [17, -7],
    [19, -2.5], [-7, 15], [-2, 17], [-16.5, 12.5], [-9, 14.5], [20, 6]
  ],
  /** Circles (x, z, r) that trees must stay out of. */
  exclusions: [
    [-2, -5, 7.5],    // Westminster
    [10, 13, 9.2],    // London Eye
    [11, -15, 5],     // St Paul's
    [4.6, -0.5, 1.6]  // phone box
  ]
};

/**
 * River — a ribbon mesh swept along a Catmull-Rom curve with a stylised animated
 * water shader (two-tone toon bands + foam lines) and waterfalls where it leaves the island.
 */
class River {
  constructor(parent, def, rimRadius) {
    this.group = new THREE.Group();
    parent.add(this.group);

    const pts = def.points.map(p => new THREE.Vector3(p[0], 0, p[1]));
    // Snap both ends exactly onto the (irregular) coastline so the waterfalls sit on the lip
    if (rimRadius) {
      for (const p of [pts[0], pts[pts.length - 1]]) {
        const a = Math.atan2(p.z, p.x), r = rimRadius(a) + 0.25;
        p.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      }
    }
    this.curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.5);
    this.samples = this.curve.getPoints(96);
    this.halfWidth = def.width / 2;

    // Scene fog uniforms must be present for `fog: true` ShaderMaterials
    this.uniforms = Object.assign(THREE.UniformsUtils.clone(THREE.UniformsLib.fog), {
      uTime: { value: 0 },
      uAmp: { value: 1 },
      uDeep: { value: new THREE.Color(0x3c8fd6) },
      uShallow: { value: new THREE.Color(0x7ac5f2) },
      uFoam: { value: new THREE.Color(0xeaf7ff) },
      uLight: { value: 1 },
      uAlpha: { value: 1 }
    });
    const uniforms = this.uniforms;
    const vertexShader = `
      uniform float uTime, uAmp;
      varying vec2 vUv; varying vec3 vPos;
      #include <fog_pars_vertex>
      void main() {
        vUv = uv;
        vec3 p = position;
        // gentle rolling surface — two crossed sine waves
        p.y += (sin(p.x * 1.7 + uTime * 1.6) + cos(p.z * 2.3 + uTime * 1.1)) * 0.035 * uAmp;
        vPos = p;
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`;
    const fragmentShader = `
      uniform vec3 uDeep, uShallow, uFoam;
      uniform float uTime, uLight, uAlpha;
      varying vec2 vUv; varying vec3 vPos;
      #include <fog_pars_fragment>
      void main() {
        float w1 = sin(vPos.x * 2.2 + vPos.z * 1.4 + uTime * 1.3);
        float w2 = sin(vPos.x * 0.9 - vPos.z * 2.6 + uTime * 0.9 + 1.7);
        float w = w1 * 0.5 + w2 * 0.5;
        // two-band toon water
        vec3 col = mix(uDeep, uShallow, smoothstep(0.15, 0.35, w));
        // thin foam crests
        float foam = smoothstep(0.78, 0.86, w) * (1.0 - smoothstep(0.93, 1.0, w));
        col = mix(col, uFoam, foam * 0.85);
        // foam along the banks (uv.y runs across the ribbon)
        float edge = smoothstep(0.0, 0.09, vUv.y) * smoothstep(1.0, 0.91, vUv.y);
        col = mix(uFoam, col, edge);
        col *= uLight;
        gl_FragColor = vec4(col, uAlpha);
        #include <fog_fragment>
        #include <encodings_fragment>
      }`;
    this.material = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, fog: true });
    this.fallMaterial = new THREE.ShaderMaterial({
      uniforms, vertexShader, fragmentShader, fog: true, transparent: true, side: THREE.DoubleSide
    });

    // Sandy bank under the water (slightly wider and lower)
    const bank = new THREE.Mesh(this._ribbon(this.halfWidth + 0.9, 0.045, 2), Utils.toon(0xcdb98a));
    bank.receiveShadow = true;
    this.group.add(bank);

    const water = new THREE.Mesh(this._ribbon(this.halfWidth, 0.11, 4), this.material);
    water.receiveShadow = false;
    this.group.add(water);

    // Waterfalls where the river leaves the island rim
    this._addWaterfall(this.samples[0], this.samples[2]);
    this._addWaterfall(this.samples[this.samples.length - 1], this.samples[this.samples.length - 3]);
  }

  _ribbon(halfWidth, y, across) {
    const pts = this.samples, n = pts.length;
    const verts = [], uvs = [], idx = [];
    const tangent = new THREE.Vector3(), normal = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(n - 1, i + 1)];
      tangent.subVectors(next, prev).normalize();
      normal.set(-tangent.z, 0, tangent.x);
      for (let j = 0; j <= across; j++) {
        const t = j / across;
        const off = (t - 0.5) * 2 * halfWidth;
        verts.push(p.x + normal.x * off, y, p.z + normal.z * off);
        uvs.push(i / (n - 1), t);
      }
    }
    const stride = across + 1;
    for (let i = 0; i < n - 1; i++) {
      for (let j = 0; j < across; j++) {
        const a = i * stride + j, b = a + 1, c = a + stride, d = c + 1;
        idx.push(a, b, c, b, d, c); // counter-clockwise seen from above → +y normals
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  _addWaterfall(edge, inner) {
    const dir = new THREE.Vector3().subVectors(edge, inner).setY(0).normalize();
    const geo = new THREE.PlaneGeometry(this.halfWidth * 2 + 0.3, 9, 1, 12);
    // bend the top of the sheet inward so it looks like it spills over the lip
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const t = Utils.clamp((y + 4.5) / 9, 0, 1);
      pos.setZ(i, -Math.pow(t, 3) * 0.9);
    }
    geo.computeVertexNormals();
    const fall = new THREE.Mesh(geo, this.fallMaterial);
    fall.position.set(edge.x - dir.x * 0.6, -4.4, edge.z - dir.z * 0.6);
    fall.lookAt(fall.position.x + dir.x, -4.4, fall.position.z + dir.z);
    this.group.add(fall);
  }

  /** Shortest distance from (x, z) to the river centre-line. */
  distanceTo(x, z) {
    let best = Infinity;
    for (let i = 0; i < this.samples.length; i++) {
      const p = this.samples[i];
      const d = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  }

  update(time, light, deep, shallow, amp) {
    this.uniforms.uTime.value = time;
    this.uniforms.uLight.value = light;
    this.uniforms.uDeep.value.copy(deep);
    this.uniforms.uShallow.value.copy(shallow);
    this.uniforms.uAmp.value = amp;
    this.uniforms.uAlpha.value = 0.92;
  }
}

/** Tree — round (deciduous) or pine; its canopy colour is blended from the seasonal palette. */
class Tree {
  constructor(parent, x, z, rng) {
    this.group = new THREE.Group();
    this.group.position.set(x, 0, z);
    const s = 0.75 + rng() * 0.6;
    this.group.scale.setScalar(s);
    this.group.rotation.y = rng() * Utils.TAU;
    parent.add(this.group);

    this.pine = rng() < 0.3;
    this.paletteIdx = Math.floor(rng() * 4);
    this.canopyMat = Utils.toon(0x5fae45);

    const trunk = Utils.mesh(new THREE.CylinderGeometry(0.14, 0.26, 1.4, 7), Utils.toon(0x7a4e2d));
    trunk.position.y = 0.7;
    this.group.add(trunk);

    let capY;
    if (this.pine) {
      const cones = [[1.15, 1.7, 1.9], [0.9, 1.5, 2.9], [0.6, 1.3, 3.8]];
      cones.forEach(c => {
        const m = Utils.mesh(new THREE.ConeGeometry(c[0], c[1], 8), this.canopyMat);
        m.position.y = c[2];
        this.group.add(m);
      });
      capY = 4.0;
      this.cap = Utils.mesh(new THREE.ConeGeometry(0.55, 0.9, 8), Utils.shared.snow, false, false);
      this.cap.position.y = capY + 0.3;
    } else {
      const main = Utils.mesh(new THREE.IcosahedronGeometry(1.15, 1), this.canopyMat);
      main.position.y = 2.3;
      const side = Utils.mesh(new THREE.IcosahedronGeometry(0.8, 1), this.canopyMat);
      side.position.set(0.55, 2.0, 0.35);
      this.group.add(main, side);
      capY = 3.3;
      this.cap = Utils.mesh(new THREE.SphereGeometry(1.0, 10, 6, 0, Utils.TAU, 0, Math.PI / 2), Utils.shared.snow, false, false);
      this.cap.position.y = capY - 0.15;
    }
    this.cap.scale.set(1.05, 0.0001, 1.05);
    this.cap.visible = false;
    this.group.add(this.cap);
  }

  setSeason(color, winterW) {
    this.canopyMat.color.copy(color);
    const sy = winterW * (this.pine ? 1 : 0.45);
    this.cap.visible = winterW > 0.03;
    this.cap.scale.y = Math.max(0.0001, sy);
  }
}

/** Clouds — puffy sphere clusters drifting in slow orbits; they cast soft moving shadows. */
class Clouds {
  constructor(scene, rng, count = 9) {
    this.group = new THREE.Group();
    scene.add(this.group);
    this.material = Utils.toon(0xffffff, { steps: 3 });
    this.items = [];
    for (let i = 0; i < count; i++) {
      const cloud = new THREE.Group();
      const puffs = 4 + Math.floor(rng() * 3);
      let x = 0;
      for (let j = 0; j < puffs; j++) {
        const r = 1.1 + rng() * 1.3;
        const m = Utils.mesh(new THREE.SphereGeometry(r, 12, 9), this.material, true, false);
        m.position.set(x, (rng() - 0.5) * 0.6 + r * 0.2, (rng() - 0.5) * 1.2);
        m.scale.y = 0.72;
        cloud.add(m);
        x += r * 1.25;
      }
      cloud.position.x = -x / 2;
      const holder = new THREE.Group();
      holder.add(cloud);
      holder.scale.setScalar(1.1 + rng() * 0.9);
      this.group.add(holder);
      this.items.push({
        obj: holder, angle: rng() * Utils.TAU, radius: 20 + rng() * 32,
        height: 15 + rng() * 11, speed: (0.012 + rng() * 0.02) * (rng() < 0.5 ? 1 : -1),
        bobPhase: rng() * Utils.TAU
      });
    }
  }

  update(dt, time, color) {
    this.material.color.copy(color);
    for (const c of this.items) {
      c.angle += c.speed * dt;
      c.obj.position.set(
        Math.cos(c.angle) * c.radius,
        c.height + Math.sin(time * 0.4 + c.bobPhase) * 0.6,
        Math.sin(c.angle) * c.radius
      );
      c.obj.rotation.y = -c.angle;
    }
  }
}

/**
 * Island — the floating landmass: grass top, soil band, faceted rock underside,
 * river, trees and orbiting rock debris. The whole group bobs gently.
 */
class Island {
  constructor(rng) {
    this.group = new THREE.Group();
    const R = LAYOUT.islandRadius;

    // Irregular coastline shared by every layer so they stay flush
    const rim = a => 1 + 0.04 * Math.sin(3 * a + 1.2) + 0.028 * Math.sin(7 * a + 0.5) + 0.015 * Math.sin(13 * a);

    this.grassMat = Utils.toon(0x7dd05e);
    const top = Utils.mesh(Utils.displaceRadial(new THREE.CylinderGeometry(R, R - 1.2, 1.6, 72, 1), rim), this.grassMat);
    top.position.y = -0.8;
    this.group.add(top);

    const soil = Utils.mesh(Utils.displaceRadial(new THREE.CylinderGeometry(R - 1.1, R - 4, 2.4, 56, 1), rim), Utils.toon(0x8a6243));
    soil.position.y = -2.8;
    this.group.add(soil);

    let rockGeo = new THREE.CylinderGeometry(R - 3.8, 2.2, 13.5, 30, 6);
    rockGeo = rockGeo.toNonIndexed(); // faceted low-poly look
    Utils.displaceRadial(rockGeo, (a, y) => rim(a) * (1 + 0.1 * Math.sin(5 * a + y * 0.9) + 0.07 * Math.sin(9 * a - y * 1.7)));
    const rock = Utils.mesh(rockGeo, Utils.shared.rock, false, false);
    rock.position.y = -9.6;
    this.group.add(rock);

    // Rock chunks orbiting below the island
    this.debris = [];
    for (let i = 0; i < 6; i++) {
      const size = 0.9 + rng() * 1.4;
      const m = Utils.mesh(new THREE.DodecahedronGeometry(size, 0), Utils.shared.rock, false, false);
      this.group.add(m);
      this.debris.push({
        obj: m, angle: rng() * Utils.TAU, radius: 9 + rng() * 14, y: -7 - rng() * 9,
        speed: 0.05 + rng() * 0.08, phase: rng() * Utils.TAU, spin: (rng() - 0.5) * 0.6
      });
      // grassy top on the larger chunks
      if (size > 1.6) {
        const g = Utils.mesh(new THREE.CylinderGeometry(size * 0.95, size * 0.8, 0.3, 8), this.grassMat, false, false);
        g.position.y = size * 0.8;
        m.add(g);
      }
    }

    this.river = new River(this.group, LAYOUT.river, a => rim(a) * R);

    // Trees — rejection-sampled so they avoid the river, the ring road and landmarks
    this.trees = [];
    const hr = LAYOUT.houses.map(h => [h[0], h[1], 2.5]);
    const excl = LAYOUT.exclusions.concat(hr);
    let tries = 0;
    while (this.trees.length < 34 && tries++ < 800) {
      const a = rng() * Utils.TAU, r = Math.sqrt(rng()) * (R - 2.2);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (this.river.distanceTo(x, z) < 4.3) continue;
      const ringD = Math.hypot(x - LAYOUT.ring.cx, z - LAYOUT.ring.cz);
      if (ringD > LAYOUT.ring.r - 1.9 && ringD < LAYOUT.ring.r + 2.6) continue;
      if (Math.abs(x - LAYOUT.bridge.x) < 3 && z > -4 && z < 19) continue;
      if (excl.some(e => Math.hypot(x - e[0], z - e[1]) < e[2])) continue;
      if (this.trees.some(t => Math.hypot(t.group.position.x - x, t.group.position.z - z) < 2.2)) continue;
      this.trees.push(new Tree(this.group, x, z, rng));
    }

    this._tmpColor = new THREE.Color();
  }

  /** Blends grass/foliage colours and snow caps from the current seasonal weights. */
  applySeason(seasons) {
    const S = seasons;
    S.blendColor(this.grassMat.color, 'grass');
    const winterW = S.weights[3];
    for (const t of this.trees) {
      const key = t.pine ? 'pine' : 'foliage';
      let r = 0, g = 0, b = 0;
      for (let i = 0; i < 4; i++) {
        const c = SEASONS[i][key][t.paletteIdx % SEASONS[i][key].length];
        r += c.r * S.weights[i]; g += c.g * S.weights[i]; b += c.b * S.weights[i];
      }
      this._tmpColor.setRGB(r, g, b);
      t.setSeason(this._tmpColor, winterW);
    }
  }

  update(dt, time) {
    // Gentle hover: slow vertical bob plus a barely perceptible tilt
    this.group.position.y = Math.sin(time * 0.5) * 0.45;
    this.group.rotation.z = Math.sin(time * 0.37) * 0.012;
    this.group.rotation.x = Math.cos(time * 0.29) * 0.009;

    for (const d of this.debris) {
      d.angle += d.speed * dt;
      d.obj.position.set(Math.cos(d.angle) * d.radius, d.y + Math.sin(time * 0.7 + d.phase) * 0.6, Math.sin(d.angle) * d.radius);
      d.obj.rotation.y += d.spin * dt;
    }
  }
}
