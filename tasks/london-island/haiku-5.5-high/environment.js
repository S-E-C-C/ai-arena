/* environment.js
 * Day/night cycle, sky dome, sun & moon, stars, fog and scene lighting.
 *
 *  DayNightCycle
 *    One full cycle takes DAY_LENGTH (15 s). `phase` runs 0 -> 1:
 *      0.00 noon  | 0.25 sunset (dusk begins) | 0.50 midnight | 0.75 sunrise
 *    The sun travels a circle: theta = PI/2 - phase * 2PI. It is overhead at noon,
 *    sets towards +x, is below the horizon at midnight and rises from -x.
 *    Sky, horizon, sun colour, intensities and hemisphere colours are looked up from
 *    DAY_KEYS: colours are interpolated between neighbouring keyframes with a smoothstep
 *    ease, so there are no visible steps.
 *
 *  Lamp schedule (lamp = 0..1, used for Big Ben, London Eye and Tower Bridge)
 *    fades IN  during phase 0.22 -> 0.28  (dusk starts ~ sunset)
 *    fades OUT during phase 0.66 -> 0.72  (lamps off before dawn starts)
 *
 *  Environment
 *    Writes the cycle state and the season palette into the scene every frame:
 *    sky gradient, fog, hemisphere / sun / moon lights, sun & moon sprites, stars.
 */

const DAY_LENGTH = 15;   // seconds for one complete day/night cycle

// Keyframes for the day/night palette. p = phase, sun = sun light strength,
// hemi = hemisphere light strength, hSky/hGnd = hemisphere sky & ground colours.
const DAY_KEYS = [
  { p: 0.00, top: 0x4aa8ff, horizon: 0xcfeaff, sunC: 0xfff3dc, sun: 1.25, hemi: 0.95, hSky: 0xbcdcff, hGnd: 0x8a7a5a },
  { p: 0.18, top: 0x3b86d9, horizon: 0xffd9a0, sunC: 0xffd08a, sun: 1.05, hemi: 0.80, hSky: 0xcfe3ff, hGnd: 0x8f7050 },
  { p: 0.26, top: 0x7c6fd0, horizon: 0xff9a64, sunC: 0xff9b5c, sun: 0.75, hemi: 0.60, hSky: 0x9a90d8, hGnd: 0x6a4f48 },
  { p: 0.34, top: 0x263677, horizon: 0xe0607e, sunC: 0xff8a7a, sun: 0.10, hemi: 0.40, hSky: 0x5a5fa8, hGnd: 0x3c3152 },
  { p: 0.50, top: 0x0b1435, horizon: 0x26356e, sunC: 0x9fbcff, sun: 0.00, hemi: 0.34, hSky: 0x3a4c8f, hGnd: 0x1d2440 },
  { p: 0.64, top: 0x101c4a, horizon: 0x33447f, sunC: 0x9fbcff, sun: 0.00, hemi: 0.34, hSky: 0x3a4c8f, hGnd: 0x1d2440 },
  { p: 0.72, top: 0x2c3d8a, horizon: 0xf08c9c, sunC: 0xffb0a0, sun: 0.15, hemi: 0.45, hSky: 0x8f9ad8, hGnd: 0x5a4a6a },
  { p: 0.82, top: 0x5b8ad6, horizon: 0xffc38a, sunC: 0xffb56b, sun: 0.80, hemi: 0.70, hSky: 0xc4d8ff, hGnd: 0x8f7050 },
  { p: 0.92, top: 0x4aa8ff, horizon: 0xcfeaff, sunC: 0xfff1d6, sun: 1.15, hemi: 0.90, hSky: 0xbcdcff, hGnd: 0x8a7a5a },
  { p: 1.00, top: 0x4aa8ff, horizon: 0xcfeaff, sunC: 0xfff3dc, sun: 1.25, hemi: 0.95, hSky: 0xbcdcff, hGnd: 0x8a7a5a },
];

const SKY_VERTEX = `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

// Vertical gradient: horizon colour blends into the zenith colour above, and into a
// darker ground tone below the horizon (the island floats in open sky, so this is only seen
// when the camera looks down).
const SKY_FRAGMENT = `
  uniform vec3 topColor;
  uniform vec3 horizonColor;
  uniform vec3 bottomColor;
  varying vec3 vWorldPos;
  void main() {
    float h = normalize(vWorldPos).y;
    vec3 col = h >= 0.0
      ? mix(horizonColor, topColor, smoothstep(0.0, 0.6, h))
      : mix(horizonColor, bottomColor, smoothstep(0.0, -0.35, h));
    gl_FragColor = vec4(col, 1.0);
  }
`;

class DayNightCycle {
  constructor() {
    this.keys = DAY_KEYS.map((k) => ({
      p: k.p,
      top: new THREE.Color(k.top),
      horizon: new THREE.Color(k.horizon),
      sunColor: new THREE.Color(k.sunC),
      sun: k.sun,
      hemi: k.hemi,
      hSky: new THREE.Color(k.hSky),
      hGnd: new THREE.Color(k.hGnd),
    }));
    this.clock = 0;          // seconds
    this.jumpTarget = null;  // clock value we are fast-forwarding to (manual skip)
    this.phase = 0;          // 0..1
    this.sunDir = new THREE.Vector3(0, 1, 0);   // unit vector towards the sun
    this.state = {
      top: new THREE.Color(), horizon: new THREE.Color(), sunColor: new THREE.Color(),
      sunIntensity: 1, hemiIntensity: 1,
      hemiSky: new THREE.Color(), hemiGround: new THREE.Color(),
      sunFactor: 1,    // 0 at night, 1 in full daylight
      nightness: 0,    // 0 day, 1 night
      lamp: 0,         // 0..1 lamp level
    };
    this.update(0);
  }

  /** Fast-forward to a target phase (0..1). Used by the N hotkey. */
  skipTo(phase) {
    const delta = (phase - this.phase + 1) % 1;   // forward distance on the circle
    if (delta < 0.002) return false;
    this.jumpTarget = this.clock + delta * DAY_LENGTH;
    return true;
  }

  update(dt) {
    if (this.jumpTarget !== null) {
      this.clock += dt * 6;                       // 6x while skipping, so the change still reads as a transition
      if (this.clock >= this.jumpTarget) {
        this.clock = this.jumpTarget;
        this.jumpTarget = null;
      }
    } else {
      this.clock += dt;
    }

    const p = (this.clock / DAY_LENGTH) % 1;
    this.phase = p;

    // Sun orbit. The z offset tilts the path so the sun does not pass straight over the camera.
    const theta = Math.PI / 2 - p * TAU;
    this.sunDir.set(Math.cos(theta), Math.sin(theta), 0.35).normalize();

    this._sample(p);

    const y = this.sunDir.y;
    // Gate the sun light by elevation: fades out just under the horizon.
    this.state.sunFactor = smoothstep(-0.1, 0.18, y);
    // Night strength: 0 while the sun is up, 1 once it is well below the horizon.
    this.state.nightness = smoothstep(0.05, -0.3, y);
    // Lamps: on through dusk and night, off before dawn.
    this.state.lamp = smoothstep(0.22, 0.28, p) * (1 - smoothstep(0.66, 0.72, p));
  }

  /** Interpolate keyframes at phase p into this.state (no allocations). */
  _sample(p) {
    const keys = this.keys;
    const s = this.state;
    let i = 0;
    while (i < keys.length - 2 && p > keys[i + 1].p) i++;
    const a = keys[i];
    const b = keys[i + 1];
    const u = smoothstep(a.p, b.p, p);
    s.top.copy(a.top).lerp(b.top, u);
    s.horizon.copy(a.horizon).lerp(b.horizon, u);
    s.sunColor.copy(a.sunColor).lerp(b.sunColor, u);
    s.sunIntensity = lerp(a.sun, b.sun, u);
    s.hemiIntensity = lerp(a.hemi, b.hemi, u);
    s.hemiSky.copy(a.hSky).lerp(b.hSky, u);
    s.hemiGround.copy(a.hGnd).lerp(b.hGnd, u);
  }
}

class Environment {
  constructor(scene) {
    this.scene = scene;
    scene.fog = new THREE.Fog(0xcfe6ff, 20, 120);

    // Sky dome: a big sphere with a vertical gradient shader (fog disabled).
    this.skyUniforms = {
      topColor: { value: new THREE.Color(0x4aa8ff) },
      horizonColor: { value: new THREE.Color(0xcfeaff) },
      bottomColor: { value: new THREE.Color(0x9fc8e8) },
    };
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 16), skyMat);
    sky.frustumCulled = false;
    scene.add(sky);

    // Stars: a fixed random point cloud on the sky sphere, faded in at night.
    const STAR_COUNT = 600;
    const positions = new Float32Array(STAR_COUNT * 3);
    const rnd = mulberry32(5);
    for (let i = 0; i < STAR_COUNT; i++) {
      const u = rnd() * 2 - 1;              // uniform on the sphere
      const a = rnd() * TAU;
      const r = Math.sqrt(1 - u * u);
      positions[i * 3] = r * Math.cos(a) * 250;
      positions[i * 3 + 1] = u * 250;
      positions[i * 3 + 2] = r * Math.sin(a) * 250;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.starMat = new THREE.PointsMaterial({
      color: 0xffffff, size: 1.8, sizeAttenuation: false,
      transparent: true, opacity: 0, depthWrite: false, fog: false,
    });
    this.stars = new THREE.Points(starGeo, this.starMat);
    scene.add(this.stars);

    // Sun and moon: a disc plus a glow sprite, placed on the cycle's orbit.
    const glow = makeGlowTexture();
    this.sunGroup = new THREE.Group();
    this.sunDisc = new THREE.Mesh(
      new THREE.SphereGeometry(9, 20, 14),
      new THREE.MeshBasicMaterial({ color: 0xfff3dc, fog: false })
    );
    this.sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glow, color: 0xffe2a0, transparent: true, depthWrite: false, fog: false,
    }));
    this.sunGlow.scale.set(70, 70, 1);
    this.sunGroup.add(this.sunDisc, this.sunGlow);
    scene.add(this.sunGroup);

    this.moonGroup = new THREE.Group();
    this.moonDisc = new THREE.Mesh(
      new THREE.SphereGeometry(7, 20, 14),
      new THREE.MeshBasicMaterial({ color: 0xe8efff, fog: false })
    );
    this.moonGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glow, color: 0x9fb8ff, transparent: true, depthWrite: false, fog: false,
    }));
    this.moonGlow.scale.set(45, 45, 1);
    this.moonGroup.add(this.moonDisc, this.moonGlow);
    scene.add(this.moonGroup);

    // Lights
    this.hemi = new THREE.HemisphereLight(0xbcdcff, 0x8a7a5a, 0.9);
    scene.add(this.hemi);

    this.sunLight = new THREE.DirectionalLight(0xffffff, 1.2);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.bias = -0.0008;
    const sc = this.sunLight.shadow.camera;   // ortho frustum that covers the island
    sc.left = -24; sc.right = 24; sc.top = 24; sc.bottom = -24;
    sc.near = 1; sc.far = 140;
    sc.updateProjectionMatrix();
    scene.add(this.sunLight);

    this.moonLight = new THREE.DirectionalLight(0x9fb8ff, 0);
    scene.add(this.moonLight);
  }

  /**
   * Push the day/night state and season palette into the scene.
   * @param dn      DayNightCycle
   * @param climate Climate (season palette)
   * @param dt      simulation delta (drives the slow star rotation)
   */
  apply(dn, climate, dt) {
    const s = dn.state;
    const pal = climate.palette;

    // Sky: a small share of the season tint is mixed in so seasons read in the sky too.
    const top = this.skyUniforms.topColor.value;
    const hor = this.skyUniforms.horizonColor.value;
    const bot = this.skyUniforms.bottomColor.value;
    top.copy(s.top).lerp(pal.tint, 0.12);
    hor.copy(s.horizon).lerp(pal.tint, 0.12);
    bot.copy(hor).multiplyScalar(0.45);

    // Fog: season sets density, time of day sets colour (so fog glows at sunset).
    this.scene.fog.color.copy(pal.fog).lerp(hor, 0.35);
    this.scene.fog.near = pal.fogNear;
    this.scene.fog.far = pal.fogFar;

    // Hemisphere (ambient) light
    this.hemi.color.copy(s.hemiSky);
    this.hemi.groundColor.copy(s.hemiGround);
    this.hemi.intensity = s.hemiIntensity;

    // Sun: strength is gated by elevation and by the season (summer is brighter).
    this.sunLight.color.copy(s.sunColor);
    this.sunLight.intensity = s.sunIntensity * s.sunFactor * pal.sunMul;
    this.sunLight.position.copy(dn.sunDir).multiplyScalar(40);

    // Moon: opposite the sun, blue, fades in as night deepens.
    this.moonLight.intensity = 0.6 * s.nightness;
    this.moonLight.position.copy(dn.sunDir).multiplyScalar(-40);

    // Sun and moon sprites on the sky sphere.
    this.sunGroup.position.copy(dn.sunDir).multiplyScalar(170);
    this.sunGroup.visible = dn.sunDir.y > -0.12;
    this.sunDisc.material.color.copy(s.sunColor);
    this.sunGlow.material.color.copy(s.sunColor);
    this.sunGroup.scale.setScalar(1 + (pal.sunMul - 1) * 0.5);

    this.moonGroup.position.copy(dn.sunDir).multiplyScalar(-170);
    this.moonGroup.visible = dn.sunDir.y < 0.12;

    // Stars
    this.starMat.opacity = s.nightness * 0.9;
    this.stars.rotation.y += dt * 0.01;
  }
}
