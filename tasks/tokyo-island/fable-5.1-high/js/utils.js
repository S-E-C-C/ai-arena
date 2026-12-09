/* global THREE */
/**
 * Utils — small shared helpers (math, toon material factory, geometry merging).
 * Everything lives on a single global namespace because the project uses
 * classic <script> tags so that index.html also works when opened via file://.
 */
(function (global) {
  'use strict';

  let gradientMap = null;
  let glowTexture = null;

  const Utils = {
    clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; },
    lerp(a, b, t) { return a + (b - a) * t; },

    /** Hermite smoothstep, clamped to [0,1]. Works for e0 > e1 as well (inverted ramp). */
    smoothstep(e0, e1, x) {
      const t = Utils.clamp((x - e0) / (e1 - e0), 0, 1);
      return t * t * (3 - 2 * t);
    },

    /** Frame-rate independent exponential damping. */
    damp(current, target, lambda, dt) {
      return current + (target - current) * (1 - Math.exp(-lambda * dt));
    },

    rand(lo, hi) { return lo + Math.random() * (hi - lo); },
    pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; },

    /**
     * 4-step gradient texture used by every MeshToonMaterial.
     * NearestFilter gives hard "cel" bands instead of a smooth ramp.
     */
    getToonGradient() {
      if (gradientMap) return gradientMap;
      const steps = [112, 168, 222, 255];
      const data = new Uint8Array(steps.length * 4);
      steps.forEach((v, i) => {
        data[i * 4] = v; data[i * 4 + 1] = v; data[i * 4 + 2] = v; data[i * 4 + 3] = 255;
      });
      gradientMap = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
      gradientMap.minFilter = THREE.NearestFilter;
      gradientMap.magFilter = THREE.NearestFilter;
      gradientMap.generateMipmaps = false;
      gradientMap.needsUpdate = true;
      return gradientMap;
    },

    /** Factory for the cartoon look: MeshToonMaterial + shared gradient map. */
    toon(color, extra) {
      return new THREE.MeshToonMaterial(Object.assign({
        color: color,
        gradientMap: Utils.getToonGradient()
      }, extra || {}));
    },

    /** Soft radial glow sprite texture (sun / moon halo). */
    getGlowTexture() {
      if (glowTexture) return glowTexture;
      const size = 128;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext('2d');
      const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      g.addColorStop(0.0, 'rgba(255,255,255,1)');
      g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
      g.addColorStop(0.6, 'rgba(255,255,255,0.12)');
      g.addColorStop(1.0, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
      glowTexture = new THREE.CanvasTexture(canvas);
      return glowTexture;
    },

    /** Creates a cylinder mesh that connects point a to point b (used for the tower lattice). */
    cylinderBetween(a, b, rTop, rBottom, material, radialSegments) {
      const dir = new THREE.Vector3().subVectors(b, a);
      const len = dir.length();
      const geo = new THREE.CylinderGeometry(rTop, rBottom, len, radialSegments || 6, 1);
      const mesh = new THREE.Mesh(geo, material);
      mesh.position.copy(a).addScaledVector(dir, 0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      return mesh;
    },

    /**
     * Merges many small meshes (same material) into ONE mesh to cut draw calls.
     * Each part's local transform is baked into its geometry.
     */
    mergeMeshes(parts, material) {
      const positions = [];
      const normals = [];
      const uvs = [];
      const indices = [];
      let offset = 0;
      for (const part of parts) {
        part.updateMatrix();
        const geo = part.geometry.clone().applyMatrix4(part.matrix);
        const p = geo.attributes.position;
        const n = geo.attributes.normal;
        const uv = geo.attributes.uv;
        for (let i = 0; i < p.count; i++) {
          positions.push(p.getX(i), p.getY(i), p.getZ(i));
          normals.push(n.getX(i), n.getY(i), n.getZ(i));
          uvs.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
        }
        if (geo.index) {
          for (let i = 0; i < geo.index.count; i++) indices.push(geo.index.getX(i) + offset);
        } else {
          for (let i = 0; i < p.count; i++) indices.push(i + offset);
        }
        offset += p.count;
        geo.dispose();
        part.geometry.dispose();
      }
      const merged = new THREE.BufferGeometry();
      merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      merged.setIndex(indices);
      const mesh = new THREE.Mesh(merged, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return mesh;
    },

    /** Recursively enables shadows on a subtree. */
    enableShadows(object, cast, receive) {
      object.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = cast;
          o.receiveShadow = receive;
        }
      });
    }
  };

  global.Utils = Utils;
})(window);
