/* global THREE, Utils */
/**
 * SkyDome — gradient sky shader + sun, moon and star field.
 * All colours/directions are driven from DayNightCycle.state each frame.
 */
class SkyDome {
  constructor(scene) {
    this.scene = scene;

    this.uniforms = {
      topColor: { value: new THREE.Color(0x3a8fe0) },
      horizonColor: { value: new THREE.Color(0xbfe6ff) },
      bottomColor: { value: new THREE.Color(0xd9efff) },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      sunGlowColor: { value: new THREE.Color(0xffd9a0) },
      sunGlow: { value: 1 },
      moonDir: { value: new THREE.Vector3(0, -1, 0) },
      moonGlow: { value: 0 }
    };

    // Newer three.js renamed the output-encoding chunk; support both.
    const encodeChunk = THREE.ShaderChunk.colorspace_fragment ? 'colorspace_fragment' : 'encodings_fragment';

    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: [
        'varying vec3 vWorldPosition;',
        'void main() {',
        '  vec4 wp = modelMatrix * vec4(position, 1.0);',
        '  vWorldPosition = wp.xyz;',
        '  gl_Position = projectionMatrix * viewMatrix * wp;',
        '}'
      ].join('\n'),
      fragmentShader: [
        'varying vec3 vWorldPosition;',
        'uniform vec3 topColor; uniform vec3 horizonColor; uniform vec3 bottomColor;',
        'uniform vec3 sunDir; uniform vec3 sunGlowColor; uniform float sunGlow;',
        'uniform vec3 moonDir; uniform float moonGlow;',
        'void main() {',
        '  vec3 dir = normalize(vWorldPosition - cameraPosition);',
        '  float h = dir.y;',
        '  vec3 col = (h >= 0.0)',
        '    ? mix(horizonColor, topColor, pow(h, 0.65))',
        '    : mix(horizonColor, bottomColor, pow(-h, 0.5));',
        // warm haze + bright disc glow around the sun
        '  float sd = max(dot(dir, sunDir), 0.0);',
        '  col += sunGlowColor * (pow(sd, 5.0) * 0.30 + pow(sd, 60.0) * 0.55) * sunGlow;',
        // cool halo around the moon
        '  float md = max(dot(dir, moonDir), 0.0);',
        '  col += vec3(0.55, 0.65, 0.95) * pow(md, 30.0) * 0.22 * moonGlow;',
        '  gl_FragColor = vec4(col, 1.0);',
        '  #include <' + encodeChunk + '>',
        '}'
      ].join('\n')
    });

    this.dome = new THREE.Mesh(new THREE.SphereGeometry(420, 32, 16), material);
    this.dome.frustumCulled = false;
    scene.add(this.dome);

    // --- Sun -----------------------------------------------------------------
    this.sun = new THREE.Mesh(
      new THREE.SphereGeometry(11, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0xfff3b0, fog: false })
    );
    this.sunHalo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: Utils.getGlowTexture(), color: 0xffc46b, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    }));
    this.sunHalo.scale.setScalar(90);
    this.sun.add(this.sunHalo);
    scene.add(this.sun);

    // --- Moon (with a few flattened "craters") --------------------------------
    this.moon = new THREE.Group();
    const moonBody = new THREE.Mesh(
      new THREE.SphereGeometry(8, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0xf1f3ff, fog: false })
    );
    this.moon.add(moonBody);
    const craterMat = new THREE.MeshBasicMaterial({ color: 0xc3c9e3, fog: false });
    [[2.5, 2.0, 1.6], [-2.8, -1.0, 1.2], [0.8, -3.2, 1.0], [-1.0, 2.8, 0.8]].forEach((c) => {
      const crater = new THREE.Mesh(new THREE.SphereGeometry(c[2], 12, 8), craterMat);
      crater.position.set(c[0], c[1], 7.4);
      crater.scale.z = 0.3;
      this.moon.add(crater);
    });
    this.moonHalo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: Utils.getGlowTexture(), color: 0x9fb6ff, transparent: true, opacity: 0.5,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    }));
    this.moonHalo.scale.setScalar(55);
    this.moon.add(this.moonHalo);
    scene.add(this.moon);

    // --- Stars ---------------------------------------------------------------
    const starCount = 900;
    const positions = new Float32Array(starCount * 3);
    const colors = new Float32Array(starCount * 3);
    const tint = new THREE.Color();
    for (let i = 0; i < starCount; i++) {
      // uniform points on the upper hemisphere (+ a bit below the horizon)
      const u = Math.random();
      const v = Math.random();
      const phi = Math.acos(1 - 1.15 * u);           // mostly above horizon
      const theta = v * Math.PI * 2;
      const r = 380;
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
      const k = Math.random();
      tint.setHSL(k < 0.2 ? 0.08 : k < 0.5 ? 0.6 : 0.0, k < 0.5 ? 0.5 : 0.0, 0.85 + Math.random() * 0.15);
      colors[i * 3] = tint.r; colors[i * 3 + 1] = tint.g; colors[i * 3 + 2] = tint.b;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.starMaterial = new THREE.PointsMaterial({
      size: 2.4, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0,
      depthWrite: false, fog: false
    });
    this.stars = new THREE.Points(starGeo, this.starMaterial);
    this.stars.frustumCulled = false;
    scene.add(this.stars);

    this._white = new THREE.Color(0xffffff);
  }

  /** Apply the cycle state. `time` is elapsed seconds (for twinkle / slow star drift). */
  update(state, time) {
    const u = this.uniforms;
    u.topColor.value.copy(state.skyTop);
    u.horizonColor.value.copy(state.skyHorizon);
    u.bottomColor.value.copy(state.skyBottom);
    u.sunDir.value.copy(state.sunDir);
    u.moonDir.value.copy(state.moonDir);
    u.sunGlowColor.value.copy(state.sunColor);
    // Glow fades out once the sun is well below the horizon.
    u.sunGlow.value = Utils.smoothstep(-0.25, 0.05, state.sunElevation);
    u.moonGlow.value = state.moonIntensity / 0.6;

    // Sun disc: colour drifts from white (noon) to deep orange (sunset).
    this.sun.position.copy(state.sunDir).multiplyScalar(300);
    this.sun.material.color.copy(state.sunColor).lerp(this._white, 0.45);
    this.sunHalo.material.color.copy(state.sunColor);
    this.sunHalo.material.opacity = 0.9 * u.sunGlow.value;
    this.sun.visible = state.sunElevation > -0.12;

    this.moon.position.copy(state.moonDir).multiplyScalar(320);
    this.moon.lookAt(0, 0, 0);
    this.moonHalo.material.opacity = 0.55 * Utils.clamp(state.moonIntensity / 0.6, 0, 1);
    this.moon.visible = state.moonDir.y > -0.12;

    // Stars: fade with the cycle, gentle global twinkle, very slow rotation.
    this.starMaterial.opacity = state.starOpacity * (0.82 + 0.18 * Math.sin(time * 2.7));
    this.stars.rotation.y = time * 0.004;
    this.stars.visible = state.starOpacity > 0.01;
  }
}

window.SkyDome = SkyDome;
