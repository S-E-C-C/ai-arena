/* Little London: a small, entirely procedural Three.js world. */
(() => {
  'use strict';

  const canvas = document.getElementById('scene');
  const loading = document.getElementById('loading');
  const fallback = document.getElementById('fallback');
  if (typeof THREE === 'undefined') {
    loading.classList.add('done');
    fallback.hidden = false;
    return;
  }

  try {
    const TAU = Math.PI * 2;
    const clamp01 = n => Math.max(0, Math.min(1, n));
    const smooth = n => { n = clamp01(n); return n * n * (3 - 2 * n); };
    const mix = (a, b, t) => a + (b - a) * t;
    const random = (() => { let seed = 16842; return () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }; })();

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0xc6e2dd, 24, 50);
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setClearColor(0x000000, 0);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.14;

    const camera = new THREE.OrthographicCamera(-10, 10, 6, -6, 0.1, 100);
    const cameraTarget = new THREE.Vector3(0, 1.35, 0);
    const initialAzimuth = 0.43;
    let azimuth = initialAzimuth;
    let targetAzimuth = initialAzimuth;
    function updateCamera() {
      const distance = 23;
      camera.position.set(Math.sin(azimuth) * distance, 11.2, Math.cos(azimuth) * distance);
      camera.lookAt(cameraTarget);
    }
    function resize() {
      const width = Math.max(1, canvas.clientWidth);
      const height = Math.max(1, canvas.clientHeight);
      const aspect = width / height;
      // Keep the complete island in frame even in narrow or tiny embeds.
      const viewHeight = Math.max(12.5, 14.2 / aspect);
      camera.left = -viewHeight * aspect / 2;
      camera.right = viewHeight * aspect / 2;
      camera.top = viewHeight / 2;
      camera.bottom = -viewHeight / 2;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.setSize(width, height, false);
    }
    window.addEventListener('resize', resize, { passive: true });
    resize();
    updateCamera();

    const hemi = new THREE.HemisphereLight(0xfff6df, 0x748f88, 1.25);
    scene.add(hemi);
    const sunlight = new THREE.DirectionalLight(0xffedca, 2.0);
    sunlight.position.set(-7, 13, 8);
    sunlight.castShadow = true;
    sunlight.shadow.mapSize.set(1024, 1024);
    sunlight.shadow.camera.left = -9;
    sunlight.shadow.camera.right = 9;
    sunlight.shadow.camera.top = 10;
    sunlight.shadow.camera.bottom = -10;
    sunlight.shadow.camera.near = 1;
    sunlight.shadow.camera.far = 35;
    sunlight.shadow.normalBias = 0.025;
    sunlight.shadow.bias = -0.00015;
    scene.add(sunlight);

    const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, flatShading: true, ...extra });
    const M = {
      grass: mat(0x91b77c),
      grassEdge: mat(0x6c9c6a),
      stone: mat(0xe8c795),
      stoneLight: mat(0xf8e0b3),
      stoneShade: mat(0xcaa978),
      roof: mat(0x537979),
      roofDark: mat(0x385d62),
      dark: mat(0x344d50),
      window: mat(0x587c78, { emissive: 0xe7ac59, emissiveIntensity: 0 }),
      clock: mat(0xfff4d3, { emissive: 0xffcd77, emissiveIntensity: 0 }),
      wheel: mat(0xf3eee0, { emissive: 0xb6e6f4, emissiveIntensity: 0 }),
      bridgeBlue: mat(0x5e9fa6, { emissive: 0x72b4bc, emissiveIntensity: 0 }),
      water: mat(0x76bdbe, { roughness: 0.48, metalness: 0.05 }),
      path: mat(0xdbc8a2),
      red: mat(0xc95b4f),
      redDark: mat(0xa94741),
      cream: mat(0xfff4de),
      glass: mat(0x9dcccd, { emissive: 0xffd186, emissiveIntensity: 0 }),
      trunk: mat(0x967657),
      leaves: mat(0x8fb88d),
      leavesAlt: mat(0xb3c994),
      snowCap: mat(0xf0f8f5, { transparent: true, opacity: 0, depthWrite: false }),
      black: mat(0x3b5351),
      cloud: mat(0xfffdf2),
      flowerPink: mat(0xf0b8a6),
      flowerCream: mat(0xffedd1),
      gold: mat(0xd6a76b)
    };
    const shared = {
      box: new THREE.BoxGeometry(1, 1, 1),
      sphere: new THREE.IcosahedronGeometry(1, 1),
      ball: new THREE.SphereGeometry(1, 10, 8),
      cylinder: new THREE.CylinderGeometry(1, 1, 1, 8),
      cone: new THREE.ConeGeometry(1, 1, 8)
    };
    function addMesh(parent, geometry, material, x = 0, y = 0, z = 0, cast = false, receive = false) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      mesh.castShadow = cast;
      mesh.receiveShadow = receive;
      parent.add(mesh);
      return mesh;
    }
    function box(parent, material, x, y, z, w, h, d, cast = false, receive = false) {
      const o = addMesh(parent, shared.box, material, x, y, z, cast, receive);
      o.scale.set(w, h, d);
      return o;
    }
    function ball(parent, material, x, y, z, sx, sy = sx, sz = sx, cast = false) {
      const o = addMesh(parent, shared.sphere, material, x, y, z, cast);
      o.scale.set(sx, sy, sz);
      return o;
    }
    function cylinder(parent, material, x, y, z, radius, height, cast = false) {
      const o = addMesh(parent, shared.cylinder, material, x, y, z, cast);
      o.scale.set(radius, height, radius);
      return o;
    }
    function cone(parent, material, x, y, z, radius, height, cast = false) {
      const o = addMesh(parent, shared.cone, material, x, y, z, cast);
      o.scale.set(radius, height, radius);
      return o;
    }
    function rod(parent, material, from, to, radius = 0.035) {
      const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
      const direction = new THREE.Vector3().subVectors(b, a);
      const o = cylinder(parent, material, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, radius, direction.length());
      o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
      return o;
    }
    function flatShape(parent, points, material, y) {
      const shape = new THREE.Shape();
      points.forEach(([x, z], i) => i ? shape.lineTo(x, -z) : shape.moveTo(x, -z));
      shape.closePath();
      const o = addMesh(parent, new THREE.ShapeGeometry(shape), material, 0, y, 0, false, true);
      o.rotation.x = -Math.PI / 2;
      return o;
    }

    class Island {
      constructor() {
        this.group = new THREE.Group();
        scene.add(this.group);
        this.waterLines = [];
        this.buildRock();
        this.buildLandscape();
      }
      buildRock() {
        const points = [];
        const colors = [];
        const sides = 12;
        const rings = [
          { y: -0.13, r: 5.65 }, { y: -0.75, r: 5.55 },
          { y: -1.85, r: 4.65 }, { y: -2.85, r: 3.15 }, { y: -3.75, r: 0.45 }
        ];
        const palette = [0xbb9877, 0xc9a986, 0xa9876f, 0xd2b292, 0xb89679, 0xb28c70];
        const vertex = (ring, i) => {
          const angle = (i / sides) * TAU + Math.PI / 12;
          const jitter = 1 + Math.sin(i * 3.6 + ring.y) * 0.045;
          return [Math.cos(angle) * ring.r * jitter, ring.y, Math.sin(angle) * ring.r * 0.82 * jitter];
        };
        const triangle = (a, b, c, color) => {
          const shade = new THREE.Color(color);
          [a, b, c].forEach(v => { points.push(...v); colors.push(shade.r, shade.g, shade.b); });
        };
        for (let r = 0; r < rings.length - 1; r++) {
          for (let i = 0; i < sides; i++) {
            const a = vertex(rings[r], i), b = vertex(rings[r], i + 1);
            const c = vertex(rings[r + 1], i), d = vertex(rings[r + 1], i + 1);
            triangle(a, b, c, palette[(i + r * 2) % palette.length]);
            triangle(b, d, c, palette[(i + r * 2 + 2) % palette.length]);
          }
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
        geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        geometry.computeVertexNormals();
        addMesh(this.group, geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }), 0, 0, 0, true, true);
        const turf = addMesh(this.group, new THREE.CylinderGeometry(5.62, 5.72, 0.32, 12), M.grass, 0, 0.02, 0, true, true);
        turf.scale.z = 0.82;
        turf.rotation.y = Math.PI / 12;
        const trim = addMesh(this.group, new THREE.CylinderGeometry(5.65, 5.67, 0.12, 12), M.grassEdge, 0, -0.17, 0);
        trim.scale.z = 0.82;
        trim.rotation.y = Math.PI / 12;
      }
      buildLandscape() {
        const g = this.group;
        // A Thames-blue ribbon and tiny glints sit just above the turf.
        flatShape(g, [[1.25,-4.1],[2.85,-3.9],[3.25,-2.9],[3.28,-1.8],[3.05,-.5],[3.18,.8],[3.3,2],[3.05,3.7],[1.6,4.15],[1.4,2.8],[1.48,1.45],[1.3,.15],[1.47,-1.35],[1.3,-2.65]], M.water, .192);
        const glintMaterial = new THREE.MeshBasicMaterial({ color: 0xe9f8e7, transparent: true, opacity: .65 });
        for (let i = 0; i < 13; i++) {
          const x = 1.65 + random() * 1.25, z = -3.5 + random() * 7;
          const line = box(g, glintMaterial, x, .205, z, .16 + random() * .38, .012, .025);
          this.waterLines.push({ mesh: line, width: line.scale.x, phase: random() * TAU });
        }
        box(g, M.path, -1.45, .205, .94, 5.35, .07, .7, false, true);
        box(g, M.path, 4.36, .205, .94, 1.05, .07, .7, false, true);
        const plaza = addMesh(g, new THREE.CylinderGeometry(1.28, 1.28, .07, 12), M.path, 0, .21, -.8, false, true);
        plaza.scale.z = .9;
        this.makeTrees();
        this.makeFlowers();
        this.makeBus(-2.35, .28, 1.0);
        this.makePhone(.77, .25, 1.95);
        this.makeLamp(-1.0, .25, 1.65);
        this.makeLamp(4.35, .25, 1.53);
      }
      makeTrees() {
        const placements = [
          [-4.65,-1.8,.78],[-4.85,.3,.66],[-4.0,2.35,.73],[-3.1,3.1,.57],
          [-2.35,-3.25,.7],[-.9,-3.55,.59],[.55,-3.55,.72],[1.15,-2.85,.55],
          [4.2,-2.0,.72],[4.75,-.65,.61],[4.25,2.25,.65],[3.4,3.0,.54],
          [.1,3.15,.65],[-1.25,2.8,.52]
        ];
        placements.forEach(([x,z,s], i) => {
          const tree = new THREE.Group(); tree.position.set(x, .2, z); tree.scale.setScalar(s); this.group.add(tree);
          cylinder(tree, M.trunk, 0, .42, 0, .105, .85, true);
          ball(tree, M.leaves, 0, 1.12, 0, .59, .64, .54, true);
          ball(tree, M.leavesAlt, -.32, 1.02, .05, .39, .42, .38);
          ball(tree, M.leavesAlt, .33, 1.08, -.03, .39, .43, .39);
          ball(tree, M.snowCap, 0, 1.55, 0, .44, .16, .42);
          if (i % 3 === 0) ball(tree, M.snowCap, -.32, 1.35, .05, .27, .11, .26);
        });
      }
      makeFlowers() {
        const geo = new THREE.IcosahedronGeometry(.045, 0);
        const flowerMats = [M.flowerPink, M.flowerCream];
        const meshes = flowerMats.map(material => { const m = new THREE.InstancedMesh(geo, material, 42); this.group.add(m); return m; });
        const dummy = new THREE.Object3D();
        meshes.forEach(mesh => {
          for (let i = 0; i < 42; i++) {
            let x, z;
            do { x = (random() - .5) * 10.3; z = (random() - .5) * 7.8; }
            while ((x*x)/(5.1*5.1) + (z*z)/(3.9*3.9) > 1 || (x > 1.2 && x < 3.4) || (Math.abs(z-.94)<.6));
            dummy.position.set(x, .25 + random() * .04, z); dummy.scale.setScalar(.7 + random() * .7); dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix);
          }
          mesh.instanceMatrix.needsUpdate = true;
        });
      }
      makeBus(x,y,z) {
        const bus = new THREE.Group(); bus.position.set(x,y,z); this.group.add(bus); this.bus = bus;
        box(bus, M.red, 0,.35,0, 1.08,.55,.47, true);
        box(bus, M.redDark, 0,.08,0, 1.14,.13,.5);
        box(bus, M.red, 0,.68,0, .99,.12,.46);
        for (let i=0;i<4;i++) {
          box(bus, M.glass, -.35+i*.23,.49,.241, .17,.17,.012);
          box(bus, M.glass, -.35+i*.23,.25,.241, .17,.12,.012);
        }
        box(bus, M.cream, 0,.37,.248, .93,.025,.015);
        [-.36,.36].forEach(px => [-.25,.25].forEach(pz => {
          const wheel = cylinder(bus,M.black,px,.12,pz,.12,.055); wheel.rotation.x=Math.PI/2;
          const hub = cylinder(bus,M.stoneLight,px,.12,pz*1.13,.045,.06); hub.rotation.x=Math.PI/2;
        }));
      }
      makePhone(x,y,z) {
        const booth = new THREE.Group(); booth.position.set(x,y,z); this.group.add(booth);
        box(booth,M.red,0,.42,0,.35,.78,.3,true);
        box(booth,M.redDark,0,.05,0,.4,.1,.35);
        box(booth,M.red,0,.84,0,.4,.1,.35);
        box(booth,M.cream,0,.76,.157,.28,.07,.015);
        box(booth,M.glass,0,.46,.158,.24,.42,.014);
        box(booth,M.red,0,.46,.169,.025,.44,.015);
        [.34,.46,.58].forEach(py => box(booth,M.red,0,py,.17,.25,.025,.015));
        cone(booth,M.red,0,.93,0,.23,.12);
      }
      makeLamp(x,y,z) {
        const lamp = new THREE.Group(); lamp.position.set(x,y,z); this.group.add(lamp);
        cylinder(lamp,M.black,0,.36,0,.035,.7);
        cylinder(lamp,M.black,0,.05,0,.085,.1);
        box(lamp,M.clock,0,.76,0,.16,.21,.16);
        cone(lamp,M.black,0,.9,0,.14,.12);
      }
      update(time) {
        this.group.position.y = Math.sin(time * .7) * .11;
        this.waterLines.forEach(({mesh,width,phase}) => { mesh.scale.x = width * (.75 + .25 * Math.sin(time * 1.5 + phase)); });
        this.bus.position.x = -2.35 + Math.sin(time * .3) * .15;
      }
    }

    class BigBen {
      constructor(parent) {
        this.group = new THREE.Group(); this.group.position.set(0,.23,-.8); parent.add(this.group);
        const g=this.group;
        // The low Parliament wing gives the tower a more architectural silhouette.
        box(g,M.stone,-1.28,.67,-.38,2.2,1.3,.95,true,true);
        box(g,M.stoneLight,-1.28,1.35,-.38,2.3,.12,1.03);
        box(g,M.roof,-1.28,1.47,-.38,2.25,.14,1.0);
        for(let i=0;i<6;i++) {
          const x=-2.15+i*.34;
          box(g,M.window,x,.73,.104,.17,.54,.018);
          cone(g,M.stoneLight,x,1.57,-.38,.09,.24);
        }
        box(g,M.stone,0,2.22,0,1.4,3.98,1.4,true,true);
        [0.35,.63,3.96,4.15].forEach(y => box(g,M.stoneLight,0,y,0,1.58,.12,1.58));
        [-.65,.65].forEach(x=>[-.65,.65].forEach(z=>box(g,M.stoneLight,x,2.25,z,.16,3.8,.16)));
        const arch = new THREE.Shape();
        arch.moveTo(-.105,-.22); arch.lineTo(.105,-.22); arch.lineTo(.105,.11); arch.lineTo(0,.23); arch.lineTo(-.105,.11); arch.closePath();
        const archGeometry = new THREE.ShapeGeometry(arch);
        for(let side=0;side<4;side++) {
          const angle=side*Math.PI/2;
          const face=new THREE.Group(); face.position.set(Math.sin(angle)*.711,0,Math.cos(angle)*.711); face.rotation.y=angle; g.add(face);
          for(let floor=0;floor<4;floor++) for(const x of [-.33,.33]) addMesh(face,archGeometry,M.window,x,1.08+floor*.72,.008);
        }
        box(g,M.stoneLight,0,4.86,0,1.66,1.38,1.66,true);
        box(g,M.stoneShade,0,4.24,0,1.75,.1,1.75);
        box(g,M.stoneShade,0,5.52,0,1.75,.1,1.75);
        for(let side=0;side<4;side++) this.makeClock(side);
        box(g,M.roofDark,0,5.65,0,1.72,.16,1.72);
        const roof=addMesh(g,new THREE.CylinderGeometry(.08,1.2,.92,4),M.roof,0,6.18,0,true); roof.rotation.y=Math.PI/4;
        box(g,M.gold,0,6.71,0,.1,.24,.1);
        cone(g,M.gold,0,6.92,0,.12,.25);
        [-.72,.72].forEach(x=>[-.72,.72].forEach(z=>{
          cylinder(g,M.stoneLight,x,5.68,z,.09,.35);
          cone(g,M.roof,x,5.98,z,.12,.3);
          ball(g,M.gold,x,6.15,z,.045);
        }));
      }
      makeClock(side) {
        const angle=side*Math.PI/2;
        const face=new THREE.Group(); face.position.set(Math.sin(angle)*.841,4.9,Math.cos(angle)*.841); face.rotation.y=angle; this.group.add(face);
        addMesh(face,new THREE.CircleGeometry(.51,32),M.clock,0,0,.005);
        addMesh(face,new THREE.RingGeometry(.49,.54,32),M.dark,0,0,.012);
        for(let i=0;i<12;i++) {
          const a=i*TAU/12;
          const tick=box(face,M.dark,Math.sin(a)*.42,Math.cos(a)*.42,.025,.025,.07,.012);
          tick.rotation.z=-a;
        }
        const minute=box(face,M.dark,.015,.12,.035,.025,.25,.014); minute.rotation.z=-.12;
        const hour=box(face,M.dark,-.09,.025,.04,.19,.035,.015); hour.rotation.z=-.4;
        ball(face,M.dark,0,0,.05,.035);
      }
    }

    class LondonEye {
      constructor(parent) {
        this.group=new THREE.Group(); this.group.position.set(-3.25,.22,-.85); this.group.rotation.y=.43; parent.add(this.group);
        const g=this.group, center=2.67, radius=1.88;
        box(g,M.stoneLight,0,.08,0,2.1,.16,.8,true);
        rod(g,M.wheel,[-.78,.15,.26],[0,center,.16],.075);
        rod(g,M.wheel,[.78,.15,.26],[0,center,.16],.075);
        rod(g,M.wheel,[-.66,.15,-.23],[0,center,-.13],.055);
        rod(g,M.wheel,[.66,.15,-.23],[0,center,-.13],.055);
        this.wheel=new THREE.Group(); this.wheel.position.y=center; g.add(this.wheel); this.pods=[];
        const rimGeometry = new THREE.TorusGeometry(radius,.037,8,64);
        addMesh(this.wheel,rimGeometry,M.wheel,0,0,-.1);
        addMesh(this.wheel,rimGeometry,M.wheel,0,0,.1);
        addMesh(this.wheel,new THREE.TorusGeometry(radius-.13,.018,6,64),M.wheel,0,0,0);
        for(let i=0;i<16;i++) {
          const a=i*TAU/16, x=Math.sin(a)*radius, y=Math.cos(a)*radius;
          rod(this.wheel,M.wheel,[0,0,0],[x,y,0],.014);
          rod(this.wheel,M.wheel,[x,y,-.1],[x,y,.1],.018);
          const pod=new THREE.Group(); pod.position.set(x,y,0); this.wheel.add(pod); this.pods.push(pod);
          const capsule=addMesh(pod,shared.ball,M.glass); capsule.scale.set(.13,.19,.13);
          box(pod,M.wheel,0,-.12,0,.19,.06,.2);
        }
        cylinder(g,M.roofDark,0,center,.13,.14,.3).rotation.x=Math.PI/2;
        ball(g,M.stoneLight,0,center,.3,.12);
      }
      update(time) {
        this.wheel.rotation.z=-time*.055;
        this.pods.forEach(pod=>{pod.rotation.z=-this.wheel.rotation.z;});
      }
    }

    class TowerBridge {
      constructor(parent) {
        const g=new THREE.Group(); g.position.set(2.36,.25,.92); parent.add(g); this.group=g;
        box(g,M.stoneShade,0,.11,0,3.9,.22,1.05,true,true);
        box(g,M.path,0,.24,0,3.9,.08,.91,false,true);
        [-.49,.49].forEach(z=>box(g,M.bridgeBlue,0,.33,z,3.95,.13,.08));
        [-1.35,1.35].forEach(x=>this.makeTower(x));
        [-.32,.32].forEach(z=>{
          box(g,M.stoneLight,0,1.88,z,2.75,.19,.18);
          box(g,M.bridgeBlue,0,2.04,z,2.75,.09,.08);
          for(let i=0;i<9;i++) box(g,M.bridgeBlue,-1.2+i*.3,1.93,z,.035,.22,.07);
        });
        // A shallow suspension curve and vertical hangers make the bridge legible at a glance.
        [-.52,.52].forEach(z=>{
          const curve=new THREE.QuadraticBezierCurve3(new THREE.Vector3(-1.35,1.73,z),new THREE.Vector3(0,.05,z),new THREE.Vector3(1.35,1.73,z));
          addMesh(g,new THREE.TubeGeometry(curve,32,.035,6,false),M.bridgeBlue);
          for(let i=1;i<9;i++) {
            const p=curve.getPoint(i/9);
            rod(g,M.bridgeBlue,[p.x,.36,z],[p.x,p.y,z],.018);
          }
        });
      }
      makeTower(x) {
        const g=this.group;
        box(g,M.stoneLight,x,.22,0,.85,.25,1.0,true);
        [-.28,.28].forEach(dx=>box(g,M.stone,x+dx,.97,0,.27,1.42,.82,true));
        box(g,M.stone,x,1.78,0,.86,.43,.9,true);
        box(g,M.stoneLight,x,2.03,0,.96,.13,1.0);
        box(g,M.stoneShade,x,2.14,0,.82,.12,.85);
        const roof=addMesh(g,new THREE.CylinderGeometry(.06,.63,.55,4),M.roof, x,2.47,0,true); roof.rotation.y=Math.PI/4;
        cylinder(g,M.gold,x,2.8,0,.035,.22);
        [-.3,.3].forEach(dx=>[-.32,.32].forEach(z=>{
          cylinder(g,M.stoneLight,x+dx,2.17,z,.075,.23);
          cone(g,M.roof,x+dx,2.36,z,.1,.2);
        }));
        [-.25,.25].forEach(dx=>box(g,M.window,x+dx,1.65,.461,.13,.22,.015));
      }
    }

    function createCloud(x,y,z,scale=1) {
      const g=new THREE.Group(); g.position.set(x,y,z); g.scale.setScalar(scale); scene.add(g);
      const puffs=[[-.75,0,0,.58],[-.33,.19,0,.72],[.25,.1,0,.62],[.75,-.02,0,.46]];
      puffs.forEach(([px,py,pz,r])=>ball(g,M.cloud,px,py,pz,r,r*.7,r*.7));
      box(g,M.cloud,0,-.18,0,1.6,.3,.65);
      return {group:g,base:y,phase:random()*TAU};
    }
    function makeMistTexture() {
      const c=document.createElement('canvas'); c.width=128; c.height=128;
      const ctx=c.getContext('2d');
      const gradient=ctx.createRadialGradient(64,64,4,64,64,64);
      gradient.addColorStop(0,'rgba(255,255,255,.8)'); gradient.addColorStop(.4,'rgba(255,255,255,.3)'); gradient.addColorStop(1,'rgba(255,255,255,0)');
      ctx.fillStyle=gradient; ctx.fillRect(0,0,128,128);
      return new THREE.CanvasTexture(c);
    }

    class WeatherSystem {
      constructor() {
        this.seasonTime=0;
        this.weights=[1,0,0,0];
        this.displayed=-1;
        this.dummy=new THREE.Object3D();
        this.mist=[];
        const mistTexture=makeMistTexture();
        for(let i=0;i<7;i++) {
          const material=new THREE.SpriteMaterial({map:mistTexture,color:0xf5fff7,transparent:true,opacity:.13,depthWrite:false});
          const sprite=new THREE.Sprite(material);
          sprite.position.set(-4.8+i*1.55,.25+(i%3)*.3,1.8+(i%2)*1.2);
          sprite.scale.set(3.5,1.1,1); scene.add(sprite); this.mist.push(sprite);
        }
        const leafShape=new THREE.Shape();
        [[0,-.18],[-.06,-.09],[-.16,-.10],[-.12,-.02],[-.22,.03],[-.11,.07],[-.13,.17],[-.04,.12],[0,.23],[.04,.12],[.13,.17],[.11,.07],[.22,.03],[.12,-.02],[.16,-.1],[.06,-.09]].forEach(([x,y],i)=>i?leafShape.lineTo(x,y):leafShape.moveTo(x,y));
        leafShape.closePath();
        this.leaves=this.createPool(new THREE.ShapeGeometry(leafShape),new THREE.MeshBasicMaterial({color:0xffffff,side:THREE.DoubleSide,transparent:true,opacity:0,depthWrite:false}),140,true);
        this.snow=this.createPool(new THREE.IcosahedronGeometry(.055,0),new THREE.MeshBasicMaterial({color:0xf5ffff,transparent:true,opacity:0,depthWrite:false}),280,false);
        this.colorScratch=new THREE.Color();
        this.palette={
          grass:[0x9dc18b,0x80b779,0xc8ac72,0xd5e1d8],
          edge:[0x79a779,0x679b6c,0xa68760,0xa6c2b8],
          leaves:[0x9dc598,0x79ae75,0xc77e4d,0xbacdc3],
          leavesAlt:[0xd5c5aa,0xa4c789,0xe2a95e,0xd6e4de],
          water:[0x7bbfbd,0x69c5c6,0x85b3aa,0x9fc7d1]
        };
        Object.keys(this.palette).forEach(key=>{ this.palette[key]=this.palette[key].map(c=>new THREE.Color(c)); });
        document.querySelectorAll('.season-button').forEach(button=>button.addEventListener('click',()=>{
          this.seasonTime=Number(button.dataset.season)*18;
          this.updateUI(Number(button.dataset.season));
        }));
      }
      createPool(geometry,material,count,isLeaf) {
        const mesh=new THREE.InstancedMesh(geometry,material,count);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.frustumCulled=false; scene.add(mesh);
        const particles=[];
        const color=new THREE.Color();
        const leafColors=[0xcf6944,0xe5a34e,0xb86646,0xe6b75a];
        for(let i=0;i<count;i++) {
          particles.push({x:(random()-.5)*13,y:random()*10,z:(random()-.5)*10,speed:(isLeaf?.55:.7)+random()*(isLeaf?.8:.85),phase:random()*TAU,spin:(random()-.5)*2,scale:(isLeaf?.65:.65)+random()*.8});
          if(isLeaf) mesh.setColorAt(i,color.setHex(leafColors[i%leafColors.length]));
        }
        if(mesh.instanceColor) mesh.instanceColor.needsUpdate=true;
        return {mesh,particles,isLeaf};
      }
      blendMaterial(material,palette) {
        this.colorScratch.setRGB(0,0,0);
        for(let i=0;i<4;i++) {
          this.colorScratch.r += palette[i].r * this.weights[i];
          this.colorScratch.g += palette[i].g * this.weights[i];
          this.colorScratch.b += palette[i].b * this.weights[i];
        }
        material.color.copy(this.colorScratch);
      }
      updatePool(pool,dt,time,opacity) {
        pool.mesh.material.opacity=opacity;
        pool.mesh.visible=opacity>.005;
        if(!pool.mesh.visible) return;
        // Fixed-size instanced pools wrap particles back to the top; nothing is allocated per flake.
        const d=this.dummy;
        pool.particles.forEach((p,i)=>{
          p.y-=p.speed*dt;
          if(p.y<-.1){p.y=9.5;p.x=(random()-.5)*13;p.z=(random()-.5)*10;}
          const sway=Math.sin(time*(pool.isLeaf?1.4:.75)+p.phase)*(pool.isLeaf?.38:.18);
          d.position.set(p.x+sway,p.y,p.z+Math.cos(time*.7+p.phase)*.15);
          if(pool.isLeaf) d.rotation.set(time*p.spin+p.phase,time*.8+p.phase,time*p.spin*.7);
          else d.rotation.set(0,0,0);
          d.scale.setScalar(p.scale); d.updateMatrix(); pool.mesh.setMatrixAt(i,d.matrix);
        });
        pool.mesh.instanceMatrix.needsUpdate=true;
      }
      updateUI(index) {
        if(index===this.displayed) return;
        this.displayed=index;
        const info=[
          ['Spring','A little mist, fresh blooms, and new beginnings.','✳'],
          ['Summer','Long sunny days and a little extra golden glow.','☀'],
          ['Autumn','A flurry of falling leaves paints the city gold.','✦'],
          ['Winter','A quiet dusting of snow settles over the city.','❄']
        ][index];
        document.getElementById('season-title').textContent=info[0];
        document.getElementById('season-description').textContent=info[1];
        document.getElementById('story-icon').textContent=info[2];
        document.getElementById('season-number').textContent=`0${index+1} / 04`;
        document.getElementById('story-progress').style.width=`${(index+1)*25}%`;
        document.querySelectorAll('.season-button').forEach((button,i)=>{button.classList.toggle('active',i===index);button.setAttribute('aria-pressed',String(i===index));});
      }
      update(dt,time) {
        // Each season lasts 18 seconds; its last 4 seconds crossfade into the next one.
        this.seasonTime=(this.seasonTime+dt)%72;
        const index=Math.floor(this.seasonTime/18), next=(index+1)%4, local=this.seasonTime%18;
        const transition=smooth((local-14)/4);
        const targets=[0,0,0,0]; targets[index]=1-transition; targets[next]=transition;
        const follow=1-Math.exp(-dt*1.8);
        for(let i=0;i<4;i++) this.weights[i]+=(targets[i]-this.weights[i])*follow;
        this.updateUI(transition>.5?next:index);
        this.blendMaterial(M.grass,this.palette.grass);
        this.blendMaterial(M.grassEdge,this.palette.edge);
        this.blendMaterial(M.leaves,this.palette.leaves);
        this.blendMaterial(M.leavesAlt,this.palette.leavesAlt);
        this.blendMaterial(M.water,this.palette.water);
        M.snowCap.opacity=this.weights[3]*.96;
        this.mist.forEach((sprite,i)=>{
          sprite.material.opacity=this.weights[0]*(.12+.025*Math.sin(time*.5+i));
          sprite.position.x=-4.8+i*1.55+Math.sin(time*.3+i)*.3;
        });
        this.updatePool(this.leaves,dt,time,this.weights[2]*.95);
        this.updatePool(this.snow,dt,time,this.weights[3]*.92);
      }
    }

    class DayNightCycle {
      constructor() {
        this.offset=0; this.targetOffset=0; this.lastLabel=''; this.uiTimer=0;
        this.top=new THREE.Color(); this.bottom=new THREE.Color(); this.temp=new THREE.Color();
        this.keys=[
          [0,0x9ed0d2,0xe7eedc],[.18,0xa8d5d3,0xf2e5cc],[.29,0xc99da5,0xf4bc93],
          [.42,0x314866,0x879ba8],[.58,0x283e60,0x738b9b],[.72,0xb4a4b1,0xe9bba4],
          [.86,0xa9d2d1,0xf4e7cf],[1,0x9ed0d2,0xe7eedc]
        ].map(([t,a,b])=>[t,new THREE.Color(a),new THREE.Color(b)]);
        this.sun=new THREE.Group();
        const sunMat=new THREE.MeshBasicMaterial({color:0xffe3a0});
        addMesh(this.sun,new THREE.SphereGeometry(.54,16,12),sunMat);
        const sunRing=addMesh(this.sun,new THREE.TorusGeometry(.72,.018,6,40),new THREE.MeshBasicMaterial({color:0xfff1c3,transparent:true,opacity:.65}));
        sunRing.rotation.y=.43; scene.add(this.sun);
        this.moon=new THREE.Group();
        addMesh(this.moon,new THREE.SphereGeometry(.43,16,12),new THREE.MeshBasicMaterial({color:0xfff4d4}));
        scene.add(this.moon);
        document.getElementById('time-button').addEventListener('click',()=>{this.targetOffset+=7.5;});
      }
      update(time,dt,weather) {
        // A 15-second solar orbit. Keyed sky colours, light intensity and fog all interpolate continuously.
        this.offset+=(this.targetOffset-this.offset)*(1-Math.exp(-dt*1.1));
        const phase=((time+this.offset)%15)/15;
        let k=0;
        while(k<this.keys.length-2 && phase>this.keys[k+1][0]) k++;
        const a=this.keys[k], b=this.keys[k+1], f=smooth((phase-a[0])/(b[0]-a[0]));
        this.top.copy(a[1]).lerp(b[1],f);
        this.bottom.copy(a[2]).lerp(b[2],f);
        const night=smooth((phase-.25)/.17)*(1-smooth((phase-.60)/.17));
        const lights=smooth((phase-.19)/.12)*(1-smooth((phase-.57)/.10));
        this.temp.set(0xffc88e); this.top.lerp(this.temp,weather.weights[1]*.07+weather.weights[2]*.07);
        this.temp.set(0xd8e6ed); this.top.lerp(this.temp,weather.weights[3]*.14);
        scene.fog.color.copy(this.bottom);
        scene.fog.near=25-weather.weights[0]*3;
        scene.fog.far=50-weather.weights[0]*7;
        hemi.intensity=mix(1.25,.56,night);
        sunlight.intensity=mix(2.0,.42,night)+weather.weights[1]*.2*(1-night);
        sunlight.color.set(0xffedca).lerp(this.temp.set(0xaec5ef),night);
        // Emissive materials switch on gradually at dusk and fade out before dawn.
        M.window.emissiveIntensity=lights*.85;
        M.clock.emissiveIntensity=lights*.85;
        M.glass.emissiveIntensity=lights*.45;
        M.wheel.emissiveIntensity=lights*.65;
        M.bridgeBlue.emissiveIntensity=lights*.55;
        const angle=phase*TAU;
        this.sun.position.set(Math.sin(angle)*9,3+Math.cos(angle)*7,-8);
        this.moon.position.set(-Math.sin(angle)*9,3-Math.cos(angle)*7,-8);
        this.sun.visible=this.sun.position.y>1;
        this.moon.visible=this.moon.position.y>1;
        sunlight.position.set(-6+Math.sin(angle)*4,Math.max(5,10+Math.cos(angle)*4),8);
        this.uiTimer+=dt;
        if(this.uiTimer>.08){
          this.uiTimer=0;
          const root=document.documentElement;
          root.style.setProperty('--sky-top',`#${this.top.getHexString()}`);
          root.style.setProperty('--sky-bottom',`#${this.bottom.getHexString()}`);
          root.style.setProperty('--night-opacity',(night*.8).toFixed(2));
          document.body.classList.toggle('is-night',night>.48);
          const label=night>.55?'MOONLIGHT':phase>.19&&phase<.36?'GOLDEN HOUR':phase>.64&&phase<.82?'FIRST LIGHT':'DAYTIME';
          if(label!==this.lastLabel){
            this.lastLabel=label; document.getElementById('time-label').textContent=label;
            document.getElementById('time-icon').textContent=night>.55?'☾':'☀';
          }
        }
      }
    }

    const island=new Island();
    new BigBen(island.group);
    const eye=new LondonEye(island.group);
    new TowerBridge(island.group);
    const clouds=[
      createCloud(-7.4,3.7,-4,.9),createCloud(7.4,4.8,-5,.72),
      createCloud(-6.25,-1.25,1.2,.7),createCloud(6.15,-1.5,1.5,.85),
      createCloud(4.8,6.2,-8,.48)
    ];
    const weather=new WeatherSystem();
    const cycle=new DayNightCycle();

    let pointerX=0, dragging=false;
    canvas.addEventListener('pointerdown',event=>{
      if(event.button!==0 && event.pointerType==='mouse') return;
      dragging=true; pointerX=event.clientX; canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove',event=>{
      if(!dragging) return;
      targetAzimuth-=(event.clientX-pointerX)*.007; pointerX=event.clientX;
    });
    const endDrag=()=>{dragging=false;};
    canvas.addEventListener('pointerup',endDrag);
    canvas.addEventListener('pointercancel',endDrag);
    canvas.addEventListener('lostpointercapture',endDrag);
    canvas.addEventListener('keydown',event=>{
      if(event.key==='ArrowLeft'){targetAzimuth+=.2;event.preventDefault();}
      if(event.key==='ArrowRight'){targetAzimuth-=.2;event.preventDefault();}
    });
    function resetView(event){ if(event) event.preventDefault(); targetAzimuth=initialAzimuth; }
    document.getElementById('reset-view').addEventListener('click',resetView);
    document.getElementById('brand-reset').addEventListener('click',resetView);

    let start=performance.now(), previous=start;
    function animate(now) {
      requestAnimationFrame(animate);
      const time=(now-start)/1000;
      // Clamp physics delta after tab suspension, while the sun still follows real elapsed time.
      const dt=Math.min((now-previous)/1000,.05); previous=now;
      azimuth+=(targetAzimuth-azimuth)*(1-Math.exp(-dt*8));
      updateCamera();
      island.update(time); eye.update(time); weather.update(dt,time); cycle.update(time,dt,weather);
      clouds.forEach((cloud,i)=>{cloud.group.position.y=cloud.base+Math.sin(time*.4+cloud.phase)*.12;cloud.group.position.x+=Math.sin(time*.15+i)*dt*.015;});
      renderer.render(scene,camera);
    }
    requestAnimationFrame(animate);
    loading.classList.add('done');
  } catch(error) {
    console.error('Little London could not start:',error);
    loading.classList.add('done');
    fallback.hidden=false;
  }
})();
