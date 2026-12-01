/* Dev-only test double for the parts of the three.js API this project uses.
   Math classes are real implementations so the simulation exercises the same
   arithmetic the browser would. Not part of the deliverable. */
(function (G) {
  'use strict';

  const stats = {
    geometries: 0, materials: 0, textures: 0, objects: 0,
    vectors: 0, matrices: 0, colors: 0, quats: 0, eulers: 0, attributes: 0
  };
  G.MOCK_STATS = stats;

  /* ----------------------------- math ----------------------------- */
  class Vector2 {
    constructor (x, y) { this.x = x || 0; this.y = y || 0; }
    set (x, y) { this.x = x; this.y = y; return this; }
    copy (v) { this.x = v.x; this.y = v.y; return this; }
    clone () { return new Vector2(this.x, this.y); }
    length () { return Math.hypot(this.x, this.y); }
  }
  class Vector3 {
    constructor (x, y, z) { stats.vectors++; this.x = x || 0; this.y = y || 0; this.z = z || 0; }
    set (x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    setScalar (s) { this.x = this.y = this.z = s; return this; }
    copy (v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    clone () { return new Vector3(this.x, this.y, this.z); }
    add (v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
    sub (v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
    addScaledVector (v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
    multiplyScalar (s) { this.x *= s; this.y *= s; this.z *= s; return this; }
    lengthSq () { return this.x * this.x + this.y * this.y + this.z * this.z; }
    length () { return Math.sqrt(this.lengthSq()); }
    normalize () { const l = this.length() || 1; return this.multiplyScalar(1 / l); }
    distanceTo (v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
    lerp (v, t) { this.x += (v.x - this.x) * t; this.y += (v.y - this.y) * t; this.z += (v.z - this.z) * t; return this; }
    applyMatrix4 (m) {
      const e = m.elements, x = this.x, y = this.y, z = this.z;
      const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15] || 1);
      this.x = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w;
      this.y = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w;
      this.z = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w;
      return this;
    }
    transformDirection (m) {
      const e = m.elements, x = this.x, y = this.y, z = this.z;
      this.x = e[0] * x + e[4] * y + e[8] * z;
      this.y = e[1] * x + e[5] * y + e[9] * z;
      this.z = e[2] * x + e[6] * y + e[10] * z;
      return this.normalize();
    }
    crossVectors (a, b) {
      this.x = a.y * b.z - a.z * b.y;
      this.y = a.z * b.x - a.x * b.z;
      this.z = a.x * b.y - a.y * b.x;
      return this;
    }
    dot (v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
    subVectors (a, b) { this.x = a.x - b.x; this.y = a.y - b.y; this.z = a.z - b.z; return this; }
    addVectors (a, b) { this.x = a.x + b.x; this.y = a.y + b.y; this.z = a.z + b.z; return this; }
  }
  class Euler {
    constructor (x, y, z, order) { stats.eulers++; this.x = x || 0; this.y = y || 0; this.z = z || 0; this.order = order || 'XYZ'; }
    set (x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy (e) { this.x = e.x; this.y = e.y; this.z = e.z; return this; }
  }
  class Quaternion {
    constructor (x, y, z, w) { stats.quats++; this.x = x || 0; this.y = y || 0; this.z = z || 0; this.w = w === undefined ? 1 : w; }
    copy (q) { this.x = q.x; this.y = q.y; this.z = q.z; this.w = q.w; return this; }
    setFromEuler (e) {
      const c1 = Math.cos(e.x / 2), c2 = Math.cos(e.y / 2), c3 = Math.cos(e.z / 2);
      const s1 = Math.sin(e.x / 2), s2 = Math.sin(e.y / 2), s3 = Math.sin(e.z / 2);
      this.x = s1 * c2 * c3 + c1 * s2 * s3;
      this.y = c1 * s2 * c3 - s1 * c2 * s3;
      this.z = c1 * c2 * s3 + s1 * s2 * c3;
      this.w = c1 * c2 * c3 - s1 * s2 * s3;
      return this;
    }
    setFromUnitVectors (from, to) {
      let r = from.x * to.x + from.y * to.y + from.z * to.z + 1;
      if (r < 1e-8) {
        r = 0;
        if (Math.abs(from.x) > Math.abs(from.z)) { this.x = -from.y; this.y = from.x; this.z = 0; }
        else { this.x = 0; this.y = -from.z; this.z = from.y; }
      } else {
        this.x = from.y * to.z - from.z * to.y;
        this.y = from.z * to.x - from.x * to.z;
        this.z = from.x * to.y - from.y * to.x;
      }
      this.w = r;
      const l = Math.hypot(this.x, this.y, this.z, this.w) || 1;
      this.x /= l; this.y /= l; this.z /= l; this.w /= l;
      return this;
    }
  }
  class Matrix4 {
    constructor () { stats.matrices++; this.elements = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
    identity () { this.elements = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; return this; }
    copy (m) { this.elements = m.elements.slice(); return this; }
    compose (p, q, s) {
      const te = this.elements;
      const x = q.x, y = q.y, z = q.z, w = q.w;
      const x2 = x + x, y2 = y + y, z2 = z + z;
      const xx = x * x2, xy = x * y2, xz = x * z2;
      const yy = y * y2, yz = y * z2, zz = z * z2;
      const wx = w * x2, wy = w * y2, wz = w * z2;
      te[0] = (1 - (yy + zz)) * s.x; te[1] = (xy + wz) * s.x; te[2] = (xz - wy) * s.x; te[3] = 0;
      te[4] = (xy - wz) * s.y; te[5] = (1 - (xx + zz)) * s.y; te[6] = (yz + wx) * s.y; te[7] = 0;
      te[8] = (xz + wy) * s.z; te[9] = (yz - wx) * s.z; te[10] = (1 - (xx + yy)) * s.z; te[11] = 0;
      te[12] = p.x; te[13] = p.y; te[14] = p.z; te[15] = 1;
      return this;
    }
  }
  function hue2rgb (p, q, t) {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * 6 * (2 / 3 - t);
    return p;
  }
  class Color {
    constructor (c) { stats.colors++; this.r = 1; this.g = 1; this.b = 1; if (c !== undefined) this.setHex(c); }
    setHex (h) { this.r = ((h >> 16) & 255) / 255; this.g = ((h >> 8) & 255) / 255; this.b = (h & 255) / 255; return this; }
    setRGB (r, g, b) { this.r = r; this.g = g; this.b = b; return this; }
    setScalar (s) { this.r = this.g = this.b = s; return this; }
    setHSL (h, s, l) {
      if (s === 0) { this.r = this.g = this.b = l; return this; }
      const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      const p = 2 * l - q;
      this.r = hue2rgb(p, q, h + 1 / 3); this.g = hue2rgb(p, q, h); this.b = hue2rgb(p, q, h - 1 / 3);
      return this;
    }
    copy (c) { this.r = c.r; this.g = c.g; this.b = c.b; return this; }
    clone () { const c = new Color(); return c.copy(this); }
    add (c) { this.r += c.r; this.g += c.g; this.b += c.b; return this; }
    addScaledColor (c, s) { this.r += c.r * s; this.g += c.g * s; this.b += c.b * s; return this; }
    multiply (c) { this.r *= c.r; this.g *= c.g; this.b *= c.b; return this; }
    multiplyScalar (s) { this.r *= s; this.g *= s; this.b *= s; return this; }
    lerp (c, t) { this.r += (c.r - this.r) * t; this.g += (c.g - this.g) * t; this.b += (c.b - this.b) * t; return this; }
    getHex () { return 0; }
  }

  /* --------------------------- curves ----------------------------- */
  class CatmullRomCurve3 {
    constructor (points) { this.points = points; }
    _seg (t) {
      const p = this.points, n = p.length;
      const u = Math.max(0, Math.min(1, t)) * (n - 1);
      const i = Math.min(n - 2, Math.floor(u));
      return { i: i, f: u - i };
    }
    getPoint (t, out) {
      const p = this.points;
      const { i, f } = this._seg(t);
      const p0 = p[Math.max(0, i - 1)], p1 = p[i], p2 = p[i + 1], p3 = p[Math.min(p.length - 1, i + 2)];
      const v = out || new Vector3();
      const f2 = f * f, f3 = f2 * f;
      const c = (a, b, cc, d) => 0.5 * ((2 * b) + (-a + cc) * f + (2 * a - 5 * b + 4 * cc - d) * f2 + (-a + 3 * b - 3 * cc + d) * f3);
      v.set(c(p0.x, p1.x, p2.x, p3.x), c(p0.y, p1.y, p2.y, p3.y), c(p0.z, p1.z, p2.z, p3.z));
      return v;
    }
    getTangent (t, out) {
      const e = 1e-3;
      const a = this.getPoint(Math.max(0, t - e));
      const b = this.getPoint(Math.min(1, t + e));
      const v = out || new Vector3();
      return v.set(b.x - a.x, b.y - a.y, b.z - a.z).normalize();
    }
  }
  class Shape {
    constructor (pts) { this.pts = (pts || []).slice(); }
    moveTo (x, y) { this.pts.push({ x, y }); return this; }
    lineTo (x, y) { this.pts.push({ x, y }); return this; }
  }

  /* ------------------------- geometry ----------------------------- */
  class BufferAttribute {
    constructor (array, itemSize) {
      stats.attributes++;
      this.array = array; this.itemSize = itemSize;
      this.count = array.length / itemSize;
      this.needsUpdate = false; this.usage = 0;
    }
    setUsage (u) { this.usage = u; return this; }
    getX (i) { return this.array[i * this.itemSize]; }
    getY (i) { return this.array[i * this.itemSize + 1]; }
    getZ (i) { return this.array[i * this.itemSize + 2]; }
    setX (i, v) { this.array[i * this.itemSize] = v; return this; }
    setY (i, v) { this.array[i * this.itemSize + 1] = v; return this; }
    setZ (i, v) { this.array[i * this.itemSize + 2] = v; return this; }
    setXYZ (i, x, y, z) { const o = i * this.itemSize; this.array[o] = x; this.array[o + 1] = y; this.array[o + 2] = z; return this; }
    clone () { return new BufferAttribute(this.array.slice(), this.itemSize); }
  }
  class BufferGeometry {
    constructor () { stats.geometries++; this.attributes = {}; this.index = null; this.drawRange = { start: 0, count: Infinity }; }
    setAttribute (n, a) { this.attributes[n] = a; return this; }
    getAttribute (n) { return this.attributes[n]; }
    setIndex (i) { this.index = i; return this; }
    setDrawRange (s, c) { this.drawRange.start = s; this.drawRange.count = c; return this; }
    computeVertexNormals () {
      if (!this.attributes.normal && this.attributes.position) {
        this.attributes.normal = new BufferAttribute(new Float32Array(this.attributes.position.array.length), 3);
      }
      return this;
    }
    computeBoundingSphere () { this.boundingSphere = { radius: 1, center: new Vector3() }; return this; }
    clone () {
      const g = new BufferGeometry();
      for (const k in this.attributes) g.attributes[k] = this.attributes[k].clone();
      g.index = this.index;
      return g;
    }
    dispose () {}
  }
  function gridGeometry (w, h, sw, sh) {
    const g = new BufferGeometry();
    sw = sw || 1; sh = sh || 1;
    const n = (sw + 1) * (sh + 1);
    const pos = new Float32Array(n * 3);
    let k = 0;
    for (let j = 0; j <= sh; j++) {
      for (let i = 0; i <= sw; i++) {
        pos[k * 3] = (i / sw - 0.5) * w;
        pos[k * 3 + 1] = (0.5 - j / sh) * h;
        pos[k * 3 + 2] = 0;
        k++;
      }
    }
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(n * 2), 2));
    g.computeVertexNormals();
    return g;
  }
  function dummyGeometry (n) {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array((n || 24) * 3), 3));
    g.computeVertexNormals();
    return g;
  }
  class PlaneGeometry extends BufferGeometry {
    constructor (w, h, sw, sh) { super(); const g = gridGeometry(w, h, sw, sh); this.attributes = g.attributes; }
  }
  const SimpleGeo = (n) => class extends BufferGeometry {
    constructor () { super(); const g = dummyGeometry(n); this.attributes = g.attributes; }
  };

  /* ------------------------- materials ---------------------------- */
  class Material {
    constructor (p) {
      stats.materials++;
      p = p || {};
      this.color = new Color(p.color === undefined ? 0xffffff : p.color);
      this.emissive = new Color(p.emissive === undefined ? 0x000000 : p.emissive);
      this.emissiveIntensity = p.emissiveIntensity === undefined ? 1 : p.emissiveIntensity;
      this.opacity = p.opacity === undefined ? 1 : p.opacity;
      this.transparent = !!p.transparent;
      this.map = p.map || null;
      this.gradientMap = p.gradientMap || null;
      this.side = p.side || 0;
      this.visible = true;
      this.needsUpdate = false;
      this.flatShading = !!p.flatShading;
      this.vertexColors = !!p.vertexColors;
      this.blending = p.blending || 1;
      this.depthWrite = p.depthWrite === undefined ? true : p.depthWrite;
      this.depthTest = p.depthTest === undefined ? true : p.depthTest;
      this.fog = p.fog === undefined ? true : p.fog;
      this.rotation = 0;
      this.name = '';
      this.uniforms = p.uniforms || undefined;
      this.vertexShader = p.vertexShader;
      this.fragmentShader = p.fragmentShader;
    }
    dispose () {}
  }

  /* --------------------------- objects ---------------------------- */
  class Object3D {
    constructor () {
      stats.objects++;
      this.position = new Vector3();
      this.rotation = new Euler();
      this.scale = new Vector3(1, 1, 1);
      this.quaternion = new Quaternion();
      this.matrixWorldInverse = new Matrix4();
      this.matrixWorld = new Matrix4();
      this.children = [];
      this.parent = null;
      this.visible = true;
      this.castShadow = false;
      this.receiveShadow = false;
      this.frustumCulled = true;
      this.renderOrder = 0;
      this.isObject3D = true;
    }
    add () {
      for (let i = 0; i < arguments.length; i++) {
        const o = arguments[i];
        if (!o) throw new Error('added undefined child');
        o.parent = this;
        this.children.push(o);
      }
      return this;
    }
    remove (o) { const i = this.children.indexOf(o); if (i >= 0) this.children.splice(i, 1); return this; }
    traverse (fn) { fn(this); for (let i = 0; i < this.children.length; i++) this.children[i].traverse(fn); }
    lookAt () {}
    updateMatrixWorld () {}
    getWorldPosition (v) { return v.copy(this.position); }
  }
  class Group extends Object3D {}
  class Scene extends Object3D { constructor () { super(); this.fog = null; } }
  class Mesh extends Object3D {
    constructor (g, m) {
      super();
      if (!g) throw new Error('Mesh without geometry');
      if (!m) throw new Error('Mesh without material');
      this.geometry = g; this.material = m;
    }
  }
  class InstancedMesh extends Mesh {
    constructor (g, m, n) {
      super(g, m);
      this.count = n;
      this.maxCount = n;
      this.instanceMatrix = { needsUpdate: false, setUsage () { return this; }, array: new Float32Array(n * 16) };
      this.instanceColor = null;
      this._writes = 0;
    }
    setMatrixAt (i, m) {
      if (i < 0 || i >= this.maxCount) throw new Error('setMatrixAt out of range: ' + i + '/' + this.maxCount);
      const e = m.elements;
      for (let k = 0; k < 16; k++) {
        if (!isFinite(e[k])) throw new Error('non-finite matrix element at instance ' + i);
        this.instanceMatrix.array[i * 16 + k] = e[k];
      }
      this._writes++;
    }
    getMatrixAt () {}
    setColorAt () {}
  }
  class Points extends Mesh {}
  class Sprite extends Object3D {
    constructor (m) { super(); this.material = m; this.isSprite = true; }
  }
  class Line extends Mesh {}

  /* ---------------------------- lights ---------------------------- */
  class Light extends Object3D {
    constructor (c, i) { super(); this.color = new Color(c === undefined ? 0xffffff : c); this.intensity = i === undefined ? 1 : i; }
  }
  class HemisphereLight extends Light {
    constructor (s, g, i) { super(s, i); this.groundColor = new Color(g); }
  }
  class AmbientLight extends Light {}
  class PointLight extends Light {
    constructor (c, i, d, dec) { super(c, i); this.distance = d; this.decay = dec; }
  }
  class DirectionalLight extends Light {
    constructor (c, i) {
      super(c, i);
      this.target = new Object3D();
      this.shadow = {
        mapSize: { width: 512, height: 512 },
        camera: { left: -5, right: 5, top: 5, bottom: -5, near: 0.5, far: 500, updateProjectionMatrix () {} },
        bias: 0, normalBias: 0, radius: 1
      };
    }
  }

  /* --------------------------- textures --------------------------- */
  class Texture {
    constructor () {
      stats.textures++;
      this.wrapS = this.wrapT = 1000;
      this.repeat = new Vector2(1, 1);
      this.offset = new Vector2(0, 0);
      this.needsUpdate = false;
      this.anisotropy = 1;
      this.minFilter = this.magFilter = 1006;
      this.generateMipmaps = true;
      this.colorSpace = '';
      this.encoding = 3000;
      this.image = null;
    }
    dispose () {}
  }
  class DataTexture extends Texture {
    constructor (data, w, h, f) { super(); this.data = data; this.width = w; this.height = h; this.format = f; }
  }
  class CanvasTexture extends Texture {
    constructor (c) { super(); this.image = c; }
  }

  /* --------------------------- camera ----------------------------- */
  class PerspectiveCamera extends Object3D {
    constructor (fov, aspect, near, far) {
      super();
      this.fov = fov; this.aspect = aspect; this.near = near; this.far = far;
      this.isCamera = true;
    }
    updateProjectionMatrix () {}
  }

  /* -------------------------- renderer ---------------------------- */
  class WebGLRenderer {
    constructor (p) {
      this.domElement = (p && p.canvas) || { width: 1280, height: 800, addEventListener () {}, classList: { add () {}, remove () {}, contains () { return false; } } };
      this.capabilities = { isWebGL2: true, getMaxAnisotropy () { return 8; } };
      this.shadowMap = { enabled: false, type: 0 };
      this.outputColorSpace = 'srgb';
      this.toneMapping = 0;
      this.info = { render: { calls: 0, triangles: 0 }, memory: { geometries: 0, textures: 0 } };
      this.renders = 0;
    }
    setSize () {}
    setPixelRatio () {}
    setClearColor () {}
    render () { this.renders++; }
    dispose () {}
  }

  const THREE = {
    Vector2, Vector3, Euler, Quaternion, Matrix4, Color,
    CatmullRomCurve3, Shape,
    BufferGeometry, BufferAttribute, PlaneGeometry,
    BoxGeometry: SimpleGeo(24), CylinderGeometry: SimpleGeo(36), SphereGeometry: SimpleGeo(80),
    IcosahedronGeometry: SimpleGeo(60), CircleGeometry: SimpleGeo(26), TorusGeometry: SimpleGeo(120),
    ConeGeometry: SimpleGeo(30), RingGeometry: SimpleGeo(200), LatheGeometry: SimpleGeo(300),
    ShapeGeometry: SimpleGeo(42), TubeGeometry: SimpleGeo(120),
    MeshToonMaterial: Material, MeshBasicMaterial: Material, MeshStandardMaterial: Material,
    SpriteMaterial: Material, ShaderMaterial: Material, LineBasicMaterial: Material,
    Object3D, Group, Scene, Mesh, InstancedMesh, Points, Sprite, Line,
    HemisphereLight, AmbientLight, PointLight, DirectionalLight,
    Texture, DataTexture, CanvasTexture,
    PerspectiveCamera, WebGLRenderer,
    FogExp2: class { constructor (c, d) { this.color = new Color(c); this.density = d; } },
    Fog: class { constructor (c, n, f) { this.color = new Color(c); this.near = n; this.far = f; } },
    BackSide: 1, FrontSide: 0, DoubleSide: 2,
    RepeatWrapping: 1000, ClampToEdgeWrapping: 1001,
    NearestFilter: 1003, LinearFilter: 1006,
    RedFormat: 1028, RGBAFormat: 1023, UnsignedByteType: 1009,
    AdditiveBlending: 2, NormalBlending: 1, NoBlending: 0,
    DynamicDrawUsage: 35048, StaticDrawUsage: 35044,
    PCFSoftShadowMap: 2, NoToneMapping: 0, ACESFilmicToneMapping: 4,
    SRGBColorSpace: 'srgb', LinearSRGBColorSpace: 'srgb-linear',
    sRGBEncoding: 3001, LinearEncoding: 3000,
    ColorManagement: { enabled: false, legacyMode: true },
    REVISION: '149-mock',
    MathUtils: { lerp: (a, b, t) => a + (b - a) * t, clamp: (v, a, b) => Math.max(a, Math.min(b, v)) }
  };
  G.THREE = THREE;

  /* ------------------------- browser stubs ------------------------
     Only installed when there is no real DOM (i.e. under jsc). Inside a
     browser the mock just provides window.THREE so the page can run and the
     HUD layout can be inspected without a GPU. */
  const HAS_DOM = typeof G.document !== 'undefined' && !!G.document && typeof G.document.createElement === 'function';
  if (HAS_DOM) return;

  function ctx2d () {
    const noop = function () { return undefined; };
    const grad = { addColorStop: noop };
    return {
      canvas: null,
      fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: '', globalAlpha: 1, font: '',
      fillRect: noop, strokeRect: noop, clearRect: noop, beginPath: noop, closePath: noop,
      moveTo: noop, lineTo: noop, arc: noop, fill: noop, stroke: noop, save: noop, restore: noop,
      translate: noop, rotate: noop, scale: noop, quadraticCurveTo: noop, bezierCurveTo: noop,
      createRadialGradient: () => grad, createLinearGradient: () => grad, fillText: noop,
      drawImage: noop, setTransform: noop, clip: noop, ellipse: noop
    };
  }
  function makeEl (tag) {
    const el = {
      tagName: (tag || 'div').toUpperCase(),
      width: 300, height: 150,
      clientWidth: 1280, clientHeight: 800,
      style: {}, textContent: '', innerHTML: '', hidden: false, href: '',
      classList: {
        _s: {},
        add (c) { this._s[c] = true; }, remove (c) { delete this._s[c]; },
        toggle (c, f) { if (f === undefined) f = !this._s[c]; if (f) this._s[c] = true; else delete this._s[c]; },
        contains (c) { return !!this._s[c]; }
      },
      getContext: () => ctx2d(),
      addEventListener () {}, removeEventListener () {},
      setAttribute () {}, getAttribute () { return '0'; },
      querySelector: () => makeEl('div'),
      querySelectorAll: () => [],
      appendChild (c) { return c; },
      setPointerCapture () {}, getBoundingClientRect () { return { left: 0, top: 0, width: 1280, height: 800 }; }
    };
    return el;
  }
  G.window = G;
  G.document = {
    readyState: 'loading',     // keeps main.js from auto-booting in the sim
    createElement: makeEl,
    getElementById: (id) => (G.document._els[id] || (G.document._els[id] = makeEl('div'))),
    querySelectorAll: () => [],
    querySelector: () => makeEl('div'),
    addEventListener () {},
    body: makeEl('body'),
    head: { appendChild () {} },
    hidden: false,
    _els: {}
  };
  G.innerWidth = 1280;
  G.innerHeight = 800;
  G.devicePixelRatio = 2;
  G.addEventListener = function () {};
  G.location = { href: 'file:///index.html' };
  G.rafQueue = [];
  G.requestAnimationFrame = function (cb) { G.rafQueue.push(cb); return G.rafQueue.length; };
  G.setTimeout = G.setTimeout || function (fn) { return 0; };
  G.ResizeObserver = function (cb) { this.observe = function () {}; this.disconnect = function () {}; };
  G.AudioContext = undefined;        // audio stays inert in the simulation
  G.console = G.console || { log: print, error: print, warn: print };
})(this);
