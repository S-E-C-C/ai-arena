/* London, in the air — all geometry is generated locally. */
(() => {
  if (!window.THREE) { document.getElementById('error').hidden = false; return; }
  const T = THREE, canvas = document.getElementById('scene');
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  const scene = new T.Scene();
  scene.background = new T.Color('#dbe9df');
  scene.fog = new T.Fog('#dbe9df', 22, 52);
  const camera = new T.PerspectiveCamera(32, 1, .1, 100);
  const ambient = new T.HemisphereLight(0xfff7df, 0x758f88, 2.1); scene.add(ambient);
  const sunLight = new T.DirectionalLight(0xffe6bc, 3); sunLight.position.set(-7, 14, 9); sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024); Object.assign(sunLight.shadow.camera, {left:-13,right:13,top:13,bottom:-13,near:1,far:40}); sunLight.shadow.bias = -.0004; scene.add(sunLight);
  const fill = new T.DirectionalLight(0xb8dcdf, 1); fill.position.set(8, 5, -8); scene.add(fill);
  const mat = (color, extra={}) => new T.MeshStandardMaterial({color, roughness:.82, ...extra});
  const M = {grass:mat('#9bbf83'), grassEdge:mat('#789e70'), earth:mat('#bb8b70'), earth2:mat('#d1a48b'), cream:mat('#e9d7ab'), stone:mat('#d9c29b'), dark:mat('#435c57'), roof:mat('#607c70'), red:mat('#cf5e4d'), blue:mat('#8ab8b7'), white:mat('#fff5d8'), gold:mat('#e4b66b'), water:mat('#88c2c1',{roughness:.35,metalness:.08}), trunk:mat('#947960'), pink:mat('#e6a6a2'), leaf:mat('#719e77'), leaf2:mat('#b5ca8d'), road:mat('#dfd1ac')};
  const lampMat = mat('#ffe0a1',{emissive:0xffbc55,emissiveIntensity:0});
  function mesh(geo, material, parent, x=0,y=0,z=0) { const o=new T.Mesh(geo,material); o.position.set(x,y,z); o.castShadow=true; o.receiveShadow=true; parent.add(o); return o; }
  function box(p,w,h,d,m,x,y,z){return mesh(new T.BoxGeometry(w,h,d),m,p,x,y,z)}
  function cyl(p,rt,rb,h,m,x,y,z,n=12){return mesh(new T.CylinderGeometry(rt,rb,h,n),m,p,x,y,z)}
  function sphere(p,r,m,x,y,z,detail=1){return mesh(new T.IcosahedronGeometry(r,detail),m,p,x,y,z)}
  function beam(p,a,b,r,m){const v=new T.Vector3().subVectors(b,a);const o=mesh(new T.CylinderGeometry(r,r,v.length(),7),m,p);o.position.copy(a).add(b).multiplyScalar(.5);o.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),v.normalize());return o}
  function ring(p,r,tube,m,x,y,z){const o=mesh(new T.TorusGeometry(r,tube,8,48),m,p,x,y,z);return o}
  function makeCloud(x,y,z,s){const g=new T.Group(); scene.add(g); g.position.set(x,y,z); [ [-.55,0,0,.48],[0,.18,0,.65],[.55,0,0,.48] ].forEach(a=>sphere(g,a[3],M.white,a[0],a[1],a[2],1));g.scale.setScalar(s);return g}
  const clouds=[makeCloud(-7,7,-7,.8),makeCloud(7,8,-10,.65),makeCloud(-9,4,1,.5)];
  const island = new T.Group(); scene.add(island);
  // The island is built around a flat top and a tapered, faceted underside.
  cyl(island,5.45,4.9,.4,M.grassEdge,0,0,0,9);
  cyl(island,5.38,5.38,.14,M.grass,0,.25,0,9);
  cyl(island,4.9,2.8,1.45,M.earth,0,-.9,0,9);
  cyl(island,2.8,.25,1.65,M.earth2,0,-2.43,0,9);
  // Decorative strata on the floating rock.
  cyl(island,4.25,4.05,.12,M.earth2,0,-1.33,0,9);
  const world = new T.Group(); island.add(world);
  // River across the island, tucked beneath a bridge and broken up by glints.
  const river=box(world,2.05,.035,9.5,M.water,1.55,.34,0); river.rotation.y=-.08;
  for(let i=0;i<8;i++){const glint=box(world,.35+Math.random()*.55,.012,.025,M.white,1.55+(Math.random()-.5)*1.45,.37,-4+i*1.05);glint.rotation.y=-.08;}
  // Parliament building and Big Ben.
  class BigBen {
    constructor(){const g=this.group=new T.Group();world.add(g);g.position.set(-1.3,.34,0);
      box(g,3.4,1.05,.9,M.cream,-1.25,.53,.15);box(g,3.55,.16,1.02,M.stone,-1.25,1.12,.15);
      for(let i=0;i<9;i++){let x=-2.72+i*.37;box(g,.16,.5,.025,M.dark,x,.62,.62);box(g,.20,.08,.06,M.gold,x,.98,.65);cyl(g,.035,.055,.28,M.stone,x,1.32,.15,5);}
      box(g,1.02,3.5,1.02,M.cream,0,1.75,0);box(g,1.12,.16,1.12,M.stone,0,1.05,0);box(g,1.13,.15,1.13,M.stone,0,2.85,0);
      for(let x of [-.43,.43])for(let z of [-.43,.43]){box(g,.12,3.5,.12,M.stone,x,1.78,z);cyl(g,.025,.11,.34,M.gold,x,3.13,z,4)}
      box(g,1.12,1.05,1.12,M.dark,0,3.4,0);box(g,1.2,.13,1.2,M.gold,0,3.95,0);
      for(let side=0;side<4;side++){const face=new T.Group();g.add(face);face.position.set(Math.sin(side*Math.PI/2)*.568,3.43,Math.cos(side*Math.PI/2)*.568);face.rotation.y=side*Math.PI/2;
        const disk=mesh(new T.CircleGeometry(.37,32),lampMat,face,0,0,0);disk.castShadow=false;ring(face,.37,.025,M.gold,0,0,.01);
        box(face,.025,.24,.02,M.dark,0,.09,.025); const hand=box(face,.18,.025,.02,M.dark,.075,0,.03);hand.rotation.z=.3;
        for(let j=0;j<12;j++){const a=j*Math.PI/6;sphere(face,.018,M.dark,Math.sin(a)*.3,Math.cos(a)*.3,.025,0)}
      }
      cyl(g,.05,.69,1.1,M.roof,0,4.55,0,4).rotation.y=Math.PI/4; cyl(g,.015,.06,.5,M.gold,0,5.3,0,6);sphere(g,.07,M.gold,0,5.58,0,1);
    }
  } new BigBen();
  // London Eye: two rim rings, spokes, capsules and an A-frame support.
  class LondonEye {
    constructor(){const g=this.group=new T.Group();world.add(g);g.position.set(2.65,.35,-1.9);g.rotation.y=-.18;
      const wheel=this.wheel=new T.Group();g.add(wheel);wheel.position.y=2.35;const radius=1.65;
      ring(wheel,radius,.045,M.white,0,0,0);ring(wheel,radius,.025,M.gold,0,0,.09);
      for(let i=0;i<12;i++){const a=i*Math.PI*2/12,x=Math.sin(a)*radius,y=Math.cos(a)*radius;beam(wheel,new T.Vector3(0,0,0),new T.Vector3(x,y,0),.018,M.white);const pod=new T.Group();wheel.add(pod);pod.position.set(x,y,0);sphere(pod,.15,M.dark,0,0,0,1);box(pod,.22,.1,.22,lampMat,0,0,.04);}
      sphere(wheel,.13,M.gold,0,0,.02,1);
      for(let z of [-.3,.3]){beam(g,new T.Vector3(-.9,0,z),new T.Vector3(0,2.35,0),.055,M.white);beam(g,new T.Vector3(.9,0,z),new T.Vector3(0,2.35,0),.055,M.white)}
    } update(dt){this.wheel.rotation.z-=dt*.08}
  } const eye=new LondonEye();
  // Tower Bridge straddles the water in the foreground.
  class TowerBridge {constructor(){const g=new T.Group();world.add(g);g.position.set(1.55,.36,2.15);
    box(g,3.45,.23,.72,M.road,0,.57,0);box(g,3.55,.1,.12,M.blue,0,.72,.37);box(g,3.55,.1,.12,M.blue,0,.72,-.37);
    for(const x of [-1.32,1.32]){box(g,.58,1.65,.75,M.cream,x,.83,0);box(g,.72,.14,.85,M.stone,x,1.58,0);box(g,.48,.55,.6,M.cream,x,1.91,0);cyl(g,.02,.42,.55,M.roof,x,2.45,0,4).rotation.y=Math.PI/4;
      for(const z of [-.39,.39]){box(g,.18,.42,.025,lampMat,x,.95,z);box(g,.15,.23,.025,M.dark,x,1.9,z)}
    }
    for(const z of [-.36,.36]){beam(g,new T.Vector3(-1.35,1.38,z),new T.Vector3(0,.78,z),.035,M.blue);beam(g,new T.Vector3(0,.78,z),new T.Vector3(1.35,1.38,z),.035,M.blue)}
  }}new TowerBridge();
  function tree(x,z,scale=1,pink=false){const g=new T.Group();world.add(g);g.position.set(x,.34,z);g.scale.setScalar(scale);cyl(g,.09,.14,.7,M.trunk,0,.35,0,7);sphere(g,.48,pink?M.pink:M.leaf,0,1,0,1);sphere(g,.32,pink?M.pink:M.leaf2,-.28,.91,.08,1);sphere(g,.3,pink?M.pink:M.leaf,.28,.91,.05,1)}
  [[-4,-1,.9,1],[-3.9,1.4,.8,0],[-3.1,-2.6,1,0],[-.3,-3.5,.75,1],[3.6,1,.8,0],[3.8,3,.65,1],[-2.5,3.5,.8,0],[-4,2.8,.6,0],[3.7,-3.4,.7,0]].forEach(a=>tree(...a));
  // Small houses add a village scale and familiar London colour.
  function house(x,z,c,rot=0){const g=new T.Group();world.add(g);g.position.set(x,.34,z);g.rotation.y=rot;box(g,.7,.8,.65,c,0,.4,0);const roof=cyl(g,0,.58,.4,M.roof,0,1,0,4);roof.rotation.y=Math.PI/4;box(g,.18,.3,.02,M.dark,0,.2,.336);for(const xx of [-.2,.2])box(g,.13,.18,.02,lampMat,xx,.58,.337);}
  house(-3.25,-1.5,M.red,.25);house(-2.2,-3.2,M.cream,-.2);house(3.5,0,M.red,.4);house(-3.5,2.1,M.cream,-.2);
  // Tiny red bus and telephone box.
  const bus=new T.Group();world.add(bus);bus.position.set(-.3,.47,2.75);bus.rotation.y=-.25;box(bus,.85,.44,.38,M.red,0,.22,0);box(bus,.7,.12,.39,M.dark,0,.3,0);for(const x of [-.27,.27])for(const z of [-.2,.2]){const w=cyl(bus,.08,.08,.06,M.dark,x,.07,z,10);w.rotation.x=Math.PI/2}
  box(world,.22,.62,.22,M.red,-2.8,.65,2.1);box(world,.15,.25,.015,lampMat,-2.8,.72,2.22);
  for(let i=0;i<26;i++){const a=i*2.4,r=3.3+(i%3)*.52,x=Math.cos(a)*r,z=Math.sin(a)*r;if(Math.abs(x-1.5)<1.1)continue;sphere(world,.045,i%3?M.white:M.gold,x,.4,z,0)}
  const sun=mesh(new T.SphereGeometry(.65,20,16),new T.MeshBasicMaterial({color:0xffd795}),scene);const moon=mesh(new T.SphereGeometry(.42,20,16),new T.MeshBasicMaterial({color:0xfff3cf}),scene);
  class WeatherSystem {
    constructor(){this.count=420;this.positions=new Float32Array(this.count*3);this.seeds=[];for(let i=0;i<this.count;i++){this.seeds.push({x:(Math.random()-.5)*14,z:(Math.random()-.5)*14,y:Math.random()*9,phase:Math.random()*7,speed:.6+Math.random()*.8});}this.geo=new T.BufferGeometry();this.geo.setAttribute('position',new T.BufferAttribute(this.positions,3));this.material=new T.PointsMaterial({color:0xffffff,size:.12,transparent:true,opacity:0,depthWrite:false,sizeAttenuation:true});this.points=new T.Points(this.geo,this.material);scene.add(this.points);
      this.leafGeo=new T.PlaneGeometry(.16,.24);this.leafMat=new T.MeshStandardMaterial({color:0xd6864c,side:T.DoubleSide,transparent:true,opacity:0,depthWrite:false});this.leaves=new T.InstancedMesh(this.leafGeo,this.leafMat,120);scene.add(this.leaves);this.dummy=new T.Object3D();this.tint=[new T.Color('#d97843'),new T.Color('#e6aa55'),new T.Color('#ad6446')];for(let i=0;i<120;i++)this.leaves.setColorAt(i,this.tint[i%3]);}
    update(dt,time,weights){const snow=weights[3],autumn=weights[2];this.material.opacity=snow*.9;this.leafMat.opacity=autumn*.95;this.points.visible=snow>.01;this.leaves.visible=autumn>.01;
      // Recycle particles in place; no objects are allocated during weather transitions.
      for(let i=0;i<this.count;i++){const s=this.seeds[i];s.y-=dt*s.speed*(i<120&&autumn>snow?1.1:.65);if(s.y<-.8)s.y=8.2;const sway=Math.sin(time*.9+s.phase)*(.25+(i%4)*.1);const k=i*3;this.positions[k]=s.x+sway;this.positions[k+1]=s.y;this.positions[k+2]=s.z+Math.cos(time*.6+s.phase)*.25;
        if(i<120){this.dummy.position.set(s.x+sway*2,s.y,s.z);this.dummy.rotation.set(time*.8+s.phase,time*.6+s.phase,time*.9+s.phase);this.dummy.updateMatrix();this.leaves.setMatrixAt(i,this.dummy.matrix);}}
      this.geo.attributes.position.needsUpdate=true;this.leaves.instanceMatrix.needsUpdate=true;
    }
  }const weather=new WeatherSystem();
  const seasons=[{name:'Spring',icon:'✿',desc:'A little mist & magic',sky:'#dbe9df',fog:'#dbe9df'},{name:'Summer',icon:'☼',desc:'Long, golden afternoons',sky:'#c9e6df',fog:'#c9e6df'},{name:'Autumn',icon:'✺',desc:'Leaves on the breeze',sky:'#e8d7bd',fog:'#e8d7bd'},{name:'Winter',icon:'❄',desc:'A soft blanket of snow',sky:'#d2e1e5',fog:'#d2e1e5'}];
  class SeasonCycle {constructor(){this.index=0;this.elapsed=0;this.duration=24;this.weights=[1,0,0,0];this.refresh()}
    select(i){this.index=i;this.elapsed=0;this.refresh()}
    refresh(){const s=seasons[this.index];document.getElementById('seasonName').textContent=s.name;document.getElementById('seasonIcon').textContent=s.icon;document.getElementById('seasonDescription').textContent=s.desc;document.getElementById('seasonNumber').textContent=`0${this.index+1} — 04`;document.querySelectorAll('.season-btn').forEach((b,i)=>{b.classList.toggle('active',i===this.index);b.setAttribute('aria-pressed',i===this.index?'true':'false')})}
    update(dt){this.elapsed+=dt;if(this.elapsed>=this.duration){this.elapsed-=this.duration;this.index=(this.index+1)%4;this.refresh()}const k=1-Math.exp(-dt*.55);for(let i=0;i<4;i++)this.weights[i]+=((i===this.index?1:0)-this.weights[i])*k;document.getElementById('seasonProgress').style.width=(this.elapsed/this.duration*100)+'%';}
  }const season=new SeasonCycle();document.querySelectorAll('.season-btn').forEach(b=>b.addEventListener('click',()=>season.select(Number(b.dataset.season))));
  class DayNightCycle {constructor(){this.time=3;this.sky=new T.Color();this.temp=new T.Color();this.night=new T.Color('#768b9b')}
    update(dt,weights){this.time+=dt;const angle=this.time/15*Math.PI*2;const height=Math.sin(angle); // One complete solar orbit every 15 seconds.
      const daylight=T.MathUtils.smoothstep(height,-.24,.28);const dusk=1-T.MathUtils.smoothstep(Math.abs(height),0,.36);const lamp=1-T.MathUtils.smoothstep(height,-.12,.12);
      this.sky.setRGB(0,0,0);for(let i=0;i<4;i++){this.temp.set(seasons[i].sky);this.sky.r+=this.temp.r*weights[i];this.sky.g+=this.temp.g*weights[i];this.sky.b+=this.temp.b*weights[i]}
      this.sky.lerp(this.night,(1-daylight)*.62);this.sky.lerp(this.temp.set('#eac3aa'),dusk*.22);scene.background.copy(this.sky);scene.fog.color.copy(this.sky);
      scene.fog.near=22-weights[0]*5;scene.fog.far=52-weights[0]*13;
      ambient.intensity=1.1+daylight*1.05;sunLight.intensity=.2+daylight*(2.5+weights[1]*.7);sunLight.color.set('#ffe5bf').lerp(this.temp.set('#edab83'),dusk*.5);fill.intensity=.35+daylight*.65;
      lampMat.emissiveIntensity=lamp*1.7;sun.position.set(Math.cos(angle)*12,height*10+1,-9);moon.position.set(-Math.cos(angle)*12,-height*10+1,-9);sun.visible=height>-.2;moon.visible=height<.2;
      const label=height>.28?'DAYTIME':height<-.28?'NIGHTTIME':Math.cos(angle)<0?'SUNSET':'DAWN';document.getElementById('dayLabel').textContent=label;document.getElementById('dayIcon').textContent=height<-.15?'☾':'☼';
    }}const dayNight=new DayNightCycle();
  let yaw=.64, targetYaw=yaw, dragging=false,lastX=0;canvas.addEventListener('pointerdown',e=>{dragging=true;lastX=e.clientX;canvas.setPointerCapture(e.pointerId)});canvas.addEventListener('pointermove',e=>{if(dragging){targetYaw-=(e.clientX-lastX)*.008;lastX=e.clientX}});function endDrag(){dragging=false}canvas.addEventListener('pointerup',endDrag);canvas.addEventListener('pointercancel',endDrag);
  function resize(){const w=innerWidth,h=innerHeight;renderer.setSize(w,h,false);camera.aspect=w/h;camera.fov=w/h<1.3?40:32;camera.updateProjectionMatrix()}window.addEventListener('resize',resize);resize();
  let last=performance.now(),elapsed=0;function animate(now){requestAnimationFrame(animate);const dt=Math.min((now-last)/1000,.05);last=now;elapsed+=dt;season.update(dt);dayNight.update(dt,season.weights);weather.update(dt,elapsed,season.weights);eye.update(dt);island.position.y=Math.sin(elapsed*.7)*.1;clouds.forEach((c,i)=>c.position.x+=Math.sin(elapsed*.15+i)*dt*.035);yaw+=(targetYaw-yaw)*(1-Math.exp(-dt*6));const distance=24;camera.position.set(Math.sin(yaw)*distance,14,Math.cos(yaw)*distance);camera.lookAt(0,1.1,0);
    // A view offset leaves room for the editorial title while keeping the model usable in embeds.
    const shift=innerWidth>700?-.14:innerWidth>480?-.08:0;camera.setViewOffset(innerWidth,innerHeight,innerWidth*shift,0,innerWidth,innerHeight);renderer.render(scene,camera)}requestAnimationFrame(animate);
})();
