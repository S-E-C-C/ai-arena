/*
 * DayNightCycle
 * One lap is `duration` seconds (15). phase is 0..1.
 *   0.00–0.24 白天, 0.24–0.40 黃昏, 0.40–0.68 夜晚, 0.68–0.86 黎明, then 白天.
 * Sky, fog, ambient, hemisphere and sun/moon colors are keyframed and
 * smoothstep-lerped. Artificial lights are a separate window so they turn
 * on as dusk starts and are fully off before dawn.
 *
 * Sun direction (phase t, angle = 2πt):
 *   t=0 noon (0,1,0), t=0.25 sunset (+X horizon), t=0.5 midnight, t=0.75 sunrise.
 * Moon is the opposite vector.
 */

const CYCLE_FIELDS = ["skyTop", "skyHor", "skyBot", "fog", "amb", "hemiSky", "hemiGround", "sun", "cloud", "mountain"];

function makeKey(t, name, hex, nums) {
  const key = { t: t, name: name };
  for (let i = 0; i < CYCLE_FIELDS.length; i++) {
    const f = CYCLE_FIELDS[i];
    key[f] = new THREE.Color(hex[f]);
  }
  key.ambInt = nums[0];
  key.hemiInt = nums[1];
  key.sunInt = nums[2];
  key.moonInt = nums[3];
  key.fogNear = nums[4];
  key.fogFar = nums[5];
  return key;
}

function buildKeys() {
  const keys = [
    makeKey(0.00, "白天", {
      skyTop: "#2f7dff", skyHor: "#9fd4ff", skyBot: "#c5e6ef", fog: "#b7def8",
      amb: "#fff6e4", hemiSky: "#b9dcff", hemiGround: "#5f8a40", sun: "#fff6d8",
      cloud: "#ffffff", mountain: "#7e98b0"
    }, [0.36, 0.42, 2.7, 1.6, 70, 180]),
    makeKey(0.18, "白天", {
      skyTop: "#3d86ff", skyHor: "#ffd0a0", skyBot: "#f0d2b0", fog: "#f6d7b4",
      amb: "#ffe4c4", hemiSky: "#ffd2a4", hemiGround: "#708844", sun: "#ffd59a",
      cloud: "#fff4ea", mountain: "#8e96a8"
    }, [0.34, 0.4, 2.45, 1.5, 62, 168]),
    makeKey(0.27, "黃昏", {
      skyTop: "#24306e", skyHor: "#ff6a32", skyBot: "#d86a78", fog: "#ff8750",
      amb: "#ffc2a4", hemiSky: "#ff8550", hemiGround: "#6a3c52", sun: "#ff7a32",
      cloud: "#ffc8aa", mountain: "#7a5c70"
    }, [0.38, 0.46, 2.2, 1.4, 48, 148]),
    makeKey(0.38, "黃昏", {
      skyTop: "#12163a", skyHor: "#ff5344", skyBot: "#3a2048", fog: "#c25468",
      amb: "#ffb0a2", hemiSky: "#5c345c", hemiGround: "#241428", sun: "#ff5e38",
      cloud: "#e2a8bc", mountain: "#534060"
    }, [0.3, 0.36, 1.15, 1.6, 44, 136]),
    makeKey(0.48, "夜晚", {
      skyTop: "#07091c", skyHor: "#1a245c", skyBot: "#090e1c", fog: "#12183a",
      amb: "#c5d0ff", hemiSky: "#1a265c", hemiGround: "#100e18", sun: "#6678aa",
      cloud: "#c5d2ee", mountain: "#2a3a62"
    }, [0.34, 0.48, 0.3, 1.85, 56, 156]),
    makeKey(0.64, "夜晚", {
      skyTop: "#050716", skyHor: "#141a44", skyBot: "#070b16", fog: "#0e142e",
      amb: "#b4c0f0", hemiSky: "#141c48", hemiGround: "#0c0a14", sun: "#556698",
      cloud: "#b4c2e6", mountain: "#223258"
    }, [0.32, 0.44, 0.2, 2.0, 54, 154]),
    makeKey(0.74, "黎明", {
      skyTop: "#243868", skyHor: "#ffb0c4", skyBot: "#3a4464", fog: "#e4a8bc",
      amb: "#ffd0dc", hemiSky: "#ffb0c4", hemiGround: "#342848", sun: "#ffc0c8",
      cloud: "#f0d2e0", mountain: "#686484"
    }, [0.36, 0.46, 1.6, 1.2, 46, 146]),
    makeKey(0.88, "白天", {
      skyTop: "#3c8cff", skyHor: "#b7e4ff", skyBot: "#d4eef0", fog: "#c5e6f8",
      amb: "#fff4e0", hemiSky: "#c8e6ff", hemiGround: "#689448", sun: "#fff4d4",
      cloud: "#ffffff", mountain: "#84a0b8"
    }, [0.36, 0.42, 2.55, 1.3, 66, 174])
  ];
  const end = Object.assign({}, keys[0]);
  end.t = 1;
  keys.push(end);
  return keys;
}

function phaseName(t) {
  if (t >= 0.86 || t < 0.24) return "白天";
  if (t < 0.40) return "黃昏";
  if (t < 0.68) return "夜晚";
  return "黎明";
}

class DayNightCycle {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.duration = 15;
    this.speed = 1;
    this._phase = 0.08;
    this._listeners = [];
    this._keys = buildKeys();
    this._tmp = new THREE.Color();
    this.sunDir = new THREE.Vector3(0, 1, 0);
    this.moonDir = new THREE.Vector3(0, -1, 0);
    this.state = {
      t: 0,
      name: "白天",
      light: 0,
      time: 0,
      sunDir: this.sunDir,
      moonDir: this.moonDir,
      cloudColor: new THREE.Color(),
      mountainColor: new THREE.Color(),
      sunColor: new THREE.Color()
    };
    this._buildSky();
    this._buildLights();
    this._buildBodies();
    this._wasCasting = true;
  }

  onUpdate(fn) {
    this._listeners.push(fn);
  }

  get phase() { return this._phase; }
  set phase(v) { this._phase = ((v % 1) + 1) % 1; }

  _buildSky() {
    const uniforms = {
      topColor: { value: new THREE.Color("#3d8fff") },
      horizonColor: { value: new THREE.Color("#c5e8ff") },
      bottomColor: { value: new THREE.Color("#d5eeb8") },
      sunDirection: { value: this.sunDir },
      moonDirection: { value: this.moonDir },
      sunGlare: { value: 1 },
      moonGlare: { value: 0 }
    };
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: uniforms,
      vertexShader: [
        "varying vec3 vWorldPos;",
        "void main() {",
        "  vec4 world = modelMatrix * vec4(position, 1.0);",
        "  vWorldPos = world.xyz;",
        "  gl_Position = projectionMatrix * viewMatrix * world;",
        "}"
      ].join("\n"),
      fragmentShader: [
        "varying vec3 vWorldPos;",
        "uniform vec3 topColor;",
        "uniform vec3 horizonColor;",
        "uniform vec3 bottomColor;",
        "uniform vec3 sunDirection;",
        "uniform vec3 moonDirection;",
        "uniform float sunGlare;",
        "uniform float moonGlare;",
        "void main() {",
        "  vec3 dir = normalize(vWorldPos);",
        "  float h = dir.y;",
        "  float up = smoothstep(-0.08, 0.42, h);",
        "  float down = smoothstep(-0.02, -0.62, h);",
        "  vec3 col = mix(horizonColor, topColor, up);",
        "  col = mix(col, bottomColor, down);",
        "  float sunD = max(dot(dir, normalize(sunDirection)), 0.0);",
        "  col += vec3(1.0, 0.72, 0.38) * pow(sunD, 90.0) * 1.2 * sunGlare;",
        "  col += vec3(1.0, 0.5, 0.2) * pow(sunD, 5.0) * 0.32 * sunGlare;",
        "  float moonD = max(dot(dir, normalize(moonDirection)), 0.0);",
        "  col += vec3(0.7, 0.82, 1.0) * pow(moonD, 70.0) * 0.9 * moonGlare;",
        "  gl_FragColor = vec4(col, 1.0);",
        "}"
      ].join("\n")
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(460, 28, 18), mat);
    sky.frustumCulled = false;
    sky.renderOrder = -2;
    this.scene.add(sky);
    this.skyUniforms = uniforms;

    this.scene.fog = new THREE.Fog(0xc5e4f8, 64, 170);

    const starCount = 240;
    const positions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const r = 200 + Math.random() * 30;
      const theta = Math.random() * Math.PI * 2;
      const y = 0.05 + Math.random() * 0.95;
      const ring = Math.sqrt(Math.max(0, 1 - y * y));
      positions[i * 3] = Math.cos(theta) * ring * r;
      positions[i * 3 + 1] = y * r;
      positions[i * 3 + 2] = Math.sin(theta) * ring * r;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    this.starMat = new THREE.PointsMaterial({
      color: 0xfff4d8,
      size: 1.8,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
      toneMapped: false
    });
    this.stars = new THREE.Points(starGeo, this.starMat);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -1;
    this.scene.add(this.stars);
  }

  _setupShadow(light) {
    light.castShadow = true;
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.bias = -0.00055;
    light.shadow.normalBias = 0.05;
    const cam = light.shadow.camera;
    cam.near = 2;
    cam.far = 95;
    cam.left = cam.bottom = -24;
    cam.right = cam.top = 24;
    cam.updateProjectionMatrix();
  }

  _buildLights() {
    this.ambient = new THREE.AmbientLight(0xfff3dc, 0.48);
    this.hemi = new THREE.HemisphereLight(0xc5e4ff, 0x6f9448, 0.62);
    this.sunLight = new THREE.DirectionalLight(0xfff4d2, 2.55);
    this.moonLight = new THREE.DirectionalLight(0xb7c6ff, 0);
    this._setupShadow(this.sunLight);
    this.sunTarget = new THREE.Object3D();
    this.sunTarget.position.set(0, 3.2, 0);
    this.sunLight.target = this.sunTarget;
    this.scene.add(this.ambient, this.hemi, this.sunLight, this.moonLight, this.sunTarget);
  }

  _buildBodies() {
    this.sunMat = new THREE.MeshBasicMaterial({ color: 0xffe7a2, fog: false, toneMapped: false });
    this.sunMesh = new THREE.Mesh(new THREE.SphereGeometry(6.2, 20, 16), this.sunMat);
    this.sunHaloMat = new THREE.MeshBasicMaterial({
      color: 0xffc56a,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      toneMapped: false
    });
    this.sunHalo = new THREE.Mesh(new THREE.SphereGeometry(16, 16, 12), this.sunHaloMat);
    this.sunMesh.add(this.sunHalo);

    this.moonMat = new THREE.MeshBasicMaterial({ color: 0xf6f1d4, fog: false, toneMapped: false });
    this.moonMesh = new THREE.Mesh(new THREE.SphereGeometry(4.6, 20, 16), this.moonMat);
    const craterMat = new THREE.MeshBasicMaterial({ color: 0xe2d8bc, fog: false, toneMapped: false });
    const craterGeo = new THREE.SphereGeometry(0.7, 8, 6);
    [[0.9, 0.4, 1.6], [-1.1, 1.1, 1.2], [0.2, -0.8, 1.8]].forEach(function (p) {
      const c = new THREE.Mesh(craterGeo, craterMat);
      c.position.set(p[0], p[1], p[2]);
      this.moonMesh.add(c);
    }, this);
    this.moonHaloMat = new THREE.MeshBasicMaterial({
      color: 0xc9d8ff,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      toneMapped: false
    });
    this.moonHalo = new THREE.Mesh(new THREE.SphereGeometry(8.5, 14, 10), this.moonHaloMat);
    this.moonMesh.add(this.moonHalo);

    this.scene.add(this.sunMesh, this.moonMesh);
  }

  _sample(t) {
    const keys = this._keys;
    let i = 0;
    while (i < keys.length - 2 && t >= keys[i + 1].t) i++;
    const a = keys[i];
    const b = keys[i + 1];
    const u = smoothstep(0, 1, (t - a.t) / (b.t - a.t));
    return { a: a, b: b, u: u };
  }

  _mixColor(target, a, b, u) {
    target.copy(a).lerp(b, u);
    return target;
  }

  _apply(time) {
    const t = this._phase;
    const sample = this._sample(t);
    const a = sample.a;
    const b = sample.b;
    const u = sample.u;

    /*
     * 日夜過渡：相位在 15 秒內走完 0→1，相鄰關鍵影格用 smoothstep 內插，
     * 天空、霧、環境光、半球光、日月光色一起變，避免某一層單獨跳色。
     */
    const uni = this.skyUniforms;
    this._mixColor(uni.topColor.value, a.skyTop, b.skyTop, u);
    this._mixColor(uni.horizonColor.value, a.skyHor, b.skyHor, u);
    this._mixColor(uni.bottomColor.value, a.skyBot, b.skyBot, u);
    this._mixColor(this.scene.fog.color, a.fog, b.fog, u);
    this.scene.fog.near = lerp(a.fogNear, b.fogNear, u);
    this.scene.fog.far = lerp(a.fogFar, b.fogFar, u);
    this.renderer.setClearColor(this.scene.fog.color, 1);

    this._mixColor(this.ambient.color, a.amb, b.amb, u);
    this.ambient.intensity = lerp(a.ambInt, b.ambInt, u);
    this._mixColor(this.hemi.color, a.hemiSky, b.hemiSky, u);
    this._mixColor(this.hemi.groundColor, a.hemiGround, b.hemiGround, u);
    this.hemi.intensity = lerp(a.hemiInt, b.hemiInt, u);
    this._mixColor(this.sunLight.color, a.sun, b.sun, u);
    this._mixColor(this.state.sunColor, a.sun, b.sun, u);
    this._mixColor(this.state.cloudColor, a.cloud, b.cloud, u);
    this._mixColor(this.state.mountainColor, a.mountain, b.mountain, u);

    const ang = t * Math.PI * 2;
    this.sunDir.set(Math.sin(ang), Math.cos(ang), Math.sin(ang) * 0.35).normalize();
    this.moonDir.copy(this.sunDir).multiplyScalar(-1);

    const sunUp = smoothstep(-0.12, 0.45, this.sunDir.y);
    const moonUp = smoothstep(-0.08, 0.35, this.moonDir.y);
    this.sunLight.intensity = lerp(a.sunInt, b.sunInt, u) * sunUp;
    this.moonLight.intensity = lerp(a.moonInt, b.moonInt, u) * moonUp;
    this.sunLight.position.copy(this.sunDir).multiplyScalar(42);
    this.moonLight.position.copy(this.moonDir).multiplyScalar(42);

    const cast = sunUp > 0.38;
    if (cast !== this._wasCasting) {
      this.sunLight.castShadow = cast;
      this._wasCasting = cast;
    }

    const bodyR = 118;
    this.sunMesh.position.copy(this.sunDir).multiplyScalar(bodyR);
    this.moonMesh.position.copy(this.moonDir).multiplyScalar(bodyR);
    this.sunMesh.visible = this.sunDir.y > -0.04;
    this.moonMesh.visible = this.moonDir.y > -0.02;
    this.sunMat.color.copy(this.state.sunColor);
    const sunScale = 1 + (1 - clamp(this.sunDir.y, 0, 1)) * 0.28;
    this.sunMesh.scale.setScalar(this.sunMesh.visible ? sunScale : 1);
    this.sunHaloMat.opacity = 0.12 + sunUp * 0.22;
    this.moonHaloMat.opacity = 0.08 + moonUp * 0.14;
    uni.sunGlare.value = sunUp;
    uni.moonGlare.value = moonUp;

    const starOpacity = smoothstep(0.18, -0.02, this.sunDir.y);
    this.starMat.opacity = starOpacity * (0.72 + 0.28 * (0.5 + 0.5 * Math.sin(time * 2.2)));
    this.stars.visible = starOpacity > 0.03;

    /*
     * 燈光窗口：黃昏起點（0.24）開始點亮，0.56–0.66 在黎明（0.68）之前完全熄滅。
     * 與天空內插分開，避免燈跟著顏色鍵慢慢亮到半夜才滅。
     */
    const lightsOn = smoothstep(0.24, 0.34, t) * (1 - smoothstep(0.56, 0.66, t));

    this.state.t = t;
    this.state.name = phaseName(t);
    this.state.light = lightsOn;
    this.state.time = time;
  }

  update(dt, time) {
    this._phase += (dt * this.speed) / this.duration;
    this._phase = this._phase % 1;
    if (this._phase < 0) this._phase += 1;
    this._apply(time || 0);
    for (let i = 0; i < this._listeners.length; i++) this._listeners[i](this.state);
  }
}
