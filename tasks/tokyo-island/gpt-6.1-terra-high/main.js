/* Tokyo in the Sky — all geometry is generated locally. */
(() => {
  if (!window.THREE) {
    document.getElementById('scene').innerHTML = '<p style="padding:30px">The 3D scene needs an internet connection to load Three.js.</p>';
    return;
  }
  const T = THREE, host = document.getElementById('scene');
  const scene = new T.Scene();
  scene.fog = new T.Fog(0xf2c5ad, 18, 42);
  const camera = new T.PerspectiveCamera(35, 1, .1, 100);
  const renderer = new T.WebGLRenderer({antialias:true, alpha:false, powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  host.appendChild(renderer.domElement);
  const mat = (color, extra={}) => new T.MeshStandardMaterial({color, roughness:.88, ...extra});
  const M = {grass:mat(0x789579), grassTop:mat(0xa9bd8b), earth:mat(0xb47d68), earthLight:mat(0xce9a7d), red:mat(0xc95a45), darkRed:mat(0x853d37), cream:mat(0xffedcf), white:mat(0xfff8e7), dark:mat(0x554c48), roof:mat(0x536368), tree:mat(0xbe6649), tree2:mat(0xd98555), trunk:mat(0x705246), gold:mat(0xf2c577), water:mat(0x78aeb0)};
  const lampMaterials=[];
  function box(w,h,d,m,x=0,y=0,z=0,parent){const o=new T.Mesh(new T.BoxGeometry(w,h,d),m);o.position.set(x,y,z);o.castShadow=true;o.receiveShadow=true;if(parent)parent.add(o);return o;}
  function cylinder(rt,rb,h,m,x=0,y=0,z=0,parent,segments=8){const o=new T.Mesh(new T.CylinderGeometry(rt,rb,h,segments),m);o.position.set(x,y,z);o.castShadow=true;o.receiveShadow=true;if(parent)parent.add(o);return o;}
  function sphere(r,m,x=0,y=0,z=0,parent,detail=0){const o=new T.Mesh(new T.IcosahedronGeometry(r,detail),m);o.position.set(x,y,z);o.castShadow=true;o.receiveShadow=true;if(parent)parent.add(o);return o;}
  function beam(a,b,r,m,parent){const dir=new T.Vector3().subVectors(b,a);const o=cylinder(r,r,dir.length(),m,0,0,0,parent,6);o.position.copy(a).add(b).multiplyScalar(.5);o.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),dir.normalize());return o;}
  function glowMaterial(color=0xffd38a){const m=mat(color,{emissive:new T.Color(color),emissiveIntensity:0});lampMaterials.push(m);return m;}
  const island = new T.Group(); scene.add(island);
  class Island {
    constructor(){
      // Stacked irregular low-poly rings give the floating rock a carved silhouette.
      const n=10, radii=[3.8,3.72,3.25,2.15,.38], ys=[0,-.22,-.8,-1.55,-2.12];
      const verts=[], indices=[];
      for(let j=0;j<radii.length;j++) for(let i=0;i<n;i++){const a=i/n*Math.PI*2;const wobble=1+.06*Math.sin(i*8.7);verts.push(Math.cos(a)*radii[j]*wobble,ys[j],Math.sin(a)*radii[j]*wobble);}
      for(let j=0;j<radii.length-1;j++)for(let i=0;i<n;i++){let a=j*n+i,b=j*n+(i+1)%n,c=(j+1)*n+i,d=(j+1)*n+(i+1)%n;indices.push(a,c,b,b,c,d);}
      const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(verts,3));geo.setIndex(indices);geo.computeVertexNormals();const rock=new T.Mesh(geo,M.earth);rock.castShadow=true;rock.receiveShadow=true;island.add(rock);
      cylinder(3.8,3.75,.16,M.grass,0,.025,0,island,10);cylinder(3.7,3.7,.07,M.grassTop,0,.12,0,island,10);
      // Pale winding stepping stones and a small pond add scale to the landscape.
      for(let i=0;i<8;i++){const s=cylinder(.14,.16,.035,M.cream,-.6+i*.25,.17,2.6-i*.18,island,7);s.scale.z=.7;}
      const pond=cylinder(.63,.66,.025,M.water,1.9,.17,1.45,island,20);pond.scale.z=.65;
      for(let i=0;i<5;i++){const a=i*2.3; sphere(.12,M.cream,1.9+Math.cos(a)*.65,.2,1.45+Math.sin(a)*.43,island);}
      this.tree(-2.5,.2,1.3,1);this.tree(2.75,.2,-.65,.83);this.tree(-2.35,.2,-1.9,.7);this.tree(2.6,.2,2,.58);
      for(let i=0;i<20;i++){const a=i*2.4,r=2.9+(i%3)*.18;const bush=sphere(.16+(i%3)*.035,i%2?M.grass:M.grassTop,Math.cos(a)*r,.23,Math.sin(a)*r,island);bush.scale.y=.7;}
    }
    tree(x,y,z,s){const g=new T.Group();g.position.set(x,y,z);g.scale.setScalar(s);island.add(g);cylinder(.09,.14,.8,M.trunk,0,.4,0,g,7);sphere(.48,M.tree,0,.95,0,g,1);sphere(.34,M.tree2,.28,1.05,.05,g,1);sphere(.32,M.tree,-.27,1.05,.05,g,1);sphere(.3,M.tree2,0,1.32,-.03,g,1);}
  }
  class TokyoTower {
    constructor(){const g=new T.Group();g.position.set(.05,.17,.05);island.add(g);const red=M.red, white=M.cream;
      // Four splayed legs, cross braces, and alternating bands evoke Tokyo Tower's lattice.
      const corners=[[-1,-1],[-1,1],[1,-1],[1,1]];
      corners.forEach(([x,z])=>beam(new T.Vector3(x*.78,0,z*.78),new T.Vector3(x*.19,3.15,z*.19),.085,red,g));
      for(let k=0;k<4;k++){let y=.35+k*.58, width=.78-(y/3.15)*.59, width2=.78-((y+.48)/3.15)*.59;for(let side of [-1,1]){beam(new T.Vector3(-width,y,side*width),new T.Vector3(width2,y+.48,side*width2),.026,k===2?white:red,g);beam(new T.Vector3(width,y,side*width),new T.Vector3(-width2,y+.48,side*width2),.026,red,g);beam(new T.Vector3(side*width,y,-width),new T.Vector3(side*width2,y+.48,width2),.026,red,g);beam(new T.Vector3(side*width,y,width),new T.Vector3(side*width2,y+.48,-width2),.026,red,g);}}
      box(1.24,.13,1.24,white,0,1.05,0,g);box(1.05,.12,1.05,red,0,1.18,0,g);
      box(.84,.23,.84,glowMaterial(),0,2.15,0,g);box(.99,.1,.99,red,0,2.31,0,g);box(.77,.08,.77,white,0,2.02,0,g);
      cylinder(.13,.23,.72,red,0,2.72,0,g,4);cylinder(.035,.09,.85,white,0,3.43,0,g,6);cylinder(.025,.025,.4,red,0,4.03,0,g,6);sphere(.08,M.gold,0,4.25,0,g);
    }
  }
  class Landmarks {
    constructor(){
      // Mount Fuji sits behind the tower; a second white cone forms its snowy cap.
      const fuji=new T.Group();fuji.position.set(-2.05,.17,-1.05);island.add(fuji);cylinder(0,1.05,1.65,mat(0x859e9d),0,.825,0,fuji,7);cylinder(0,.39,.61,M.white,0,1.35,0,fuji,7);
      const torii=new T.Group();torii.position.set(1.95,.17,.15);torii.rotation.y=-.24;island.add(torii);
      for(const x of [-.55,.55]){cylinder(.09,.1,1.35,M.red,x,.68,0,torii,8);box(.26,.1,.26,M.dark,x,.05,0,torii);}
      box(1.55,.14,.18,M.darkRed,0,1.4,0,torii);box(1.75,.13,.23,M.red,0,1.52,0,torii);box(1.24,.1,.14,M.red,0,1.02,0,torii);box(.26,.23,.08,M.cream,0,1.28,.13,torii);
      const shrine=new T.Group();shrine.position.set(-1.5,.17,1.25);shrine.rotation.y=.25;island.add(shrine);
      box(.9,.6,.7,M.cream,0,.35,0,shrine);box(.98,.09,.78,M.red,0,.1,0,shrine);box(.22,.4,.03,M.darkRed,0,.34,.365,shrine);const roof=box(1.15,.12,.95,M.roof,0,.72,0,shrine);roof.rotation.z=.08;box(.85,.1,.75,M.roof,0,.82,0,shrine);sphere(.08,M.gold,0,.92,0,shrine);
      for(const x of [-1,1]){const lantern=new T.Group();lantern.position.set(x*.85,0,.65);shrine.add(lantern);box(.13,.42,.13,M.dark,0,.21,0,lantern);box(.25,.3,.25,glowMaterial(),0,.52,0,lantern);box(.33,.08,.33,M.darkRed,0,.72,0,lantern);}
    }
  }
  new Island();new TokyoTower();new Landmarks();
  // Small cloud clusters orbit the island as a part of the diorama.
  const clouds=new T.Group();scene.add(clouds);const cloudMat=mat(0xfff2e3);
  function cloud(x,y,z,s){const g=new T.Group();g.position.set(x,y,z);g.scale.setScalar(s);clouds.add(g);for(const [a,b,c,r] of [[0,0,0,.55],[.45,.08,0,.4],[-.45,.02,0,.38],[.05,.28,0,.38]]){let p=sphere(r,cloudMat,a,b,c,g,1);p.scale.y=.6;}}
  cloud(-4.1,-.8,-1.8,.7);cloud(4.1,-.7,-2,.75);cloud(2.9,-1.7,2,.55);cloud(-2.9,-1.8,2,.5);
  const hemi=new T.HemisphereLight(0xffe2c6,0x857b83,2);scene.add(hemi);const sunLight=new T.DirectionalLight(0xffe1b6,3);sunLight.position.set(-5,9,6);sunLight.castShadow=true;sunLight.shadow.mapSize.set(1024,1024);sunLight.shadow.camera.left=-6;sunLight.shadow.camera.right=6;sunLight.shadow.camera.top=8;sunLight.shadow.camera.bottom=-6;sunLight.shadow.normalBias=.03;scene.add(sunLight);
  const sun=sphere(.42,mat(0xffe5a7,{emissive:0xffbd75,emissiveIntensity:.5}),0,0,0,scene,2);
  const moon=sphere(.3,mat(0xfff5dc,{emissive:0xffeac4,emissiveIntensity:.65}),0,0,0,scene,2);
  class MapleLeafSystem {
    constructor(){
      const shape=new T.Shape();shape.moveTo(0,-.22);shape.lineTo(-.07,-.1);shape.lineTo(-.23,-.13);shape.lineTo(-.16,-.02);shape.lineTo(-.25,.06);shape.lineTo(-.1,.06);shape.lineTo(-.13,.23);shape.lineTo(0,.12);shape.lineTo(.13,.23);shape.lineTo(.1,.06);shape.lineTo(.25,.06);shape.lineTo(.16,-.02);shape.lineTo(.23,-.13);shape.lineTo(.07,-.1);shape.closePath();
      this.mesh=new T.InstancedMesh(new T.ShapeGeometry(shape),new T.MeshStandardMaterial({color:0xffffff,side:T.DoubleSide,roughness:1}),120);this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);scene.add(this.mesh);this.dummy=new T.Object3D();this.leaves=[];
      const colors=[0xc4523f,0xd77947,0xe3a05a,0xb74838];
      for(let i=0;i<120;i++){this.leaves.push({x:(Math.random()-.5)*11,y:Math.random()*8-2,z:(Math.random()-.5)*8, speed:.35+Math.random()*.5,phase:Math.random()*7,spin:Math.random()*6,scale:.25+Math.random()*.35});this.mesh.setColorAt(i,new T.Color(colors[i%colors.length]));}
    }
    update(dt,time){this.leaves.forEach((p,i)=>{ // Recycle in place; no meshes or arrays are allocated as leaves fall.
      p.y-=p.speed*dt;if(p.y< -3){p.y=5;p.x=(Math.random()-.5)*11;p.z=(Math.random()-.5)*8;}
      this.dummy.position.set(p.x+Math.sin(time*1.2+p.phase)*.45,p.y,p.z+Math.cos(time*.8+p.phase)*.25);this.dummy.rotation.set(time*.7+p.spin,time*1.1+p.phase,time*.6+p.spin);this.dummy.scale.setScalar(p.scale);this.dummy.updateMatrix();this.mesh.setMatrixAt(i,this.dummy.matrix);
    });this.mesh.instanceMatrix.needsUpdate=true;}
  }
  const leaves=new MapleLeafSystem();
  class DayNightCycle {
    constructor(){this.time=1.5;this.speed=1;this.keys=[{t:0,sky:0xeebba4,fog:0xeebba4,hemi:1.8,sun:2.6},{t:.23,sky:0xf5d7bb,fog:0xf5d7bb,hemi:2.1,sun:3},{t:.42,sky:0xe99a82,fog:0xe99a82,hemi:1.25,sun:1.6},{t:.58,sky:0x464e70,fog:0x596078,hemi:.55,sun:.28},{t:.76,sky:0x313c60,fog:0x485575,hemi:.45,sun:.18},{t:.9,sky:0xc68786,fog:0xd49b90,hemi:1.1,sun:1.1},{t:1,sky:0xeebba4,fog:0xeebba4,hemi:1.8,sun:2.6}];this.color=new T.Color();this.other=new T.Color();}
    update(dt){this.time=(this.time+dt*this.speed)%15;const p=this.time/15;let i=0;while(i<this.keys.length-2&&p>this.keys[i+1].t)i++;const a=this.keys[i],b=this.keys[i+1];let f=(p-a.t)/(b.t-a.t);f=f*f*(3-2*f); // Smoothstep removes visible transitions between the art-directed color stops.
      this.color.setHex(a.sky).lerp(this.other.setHex(b.sky),f);scene.background=this.color;scene.fog.color.setHex(a.fog).lerp(this.other.setHex(b.fog),f);hemi.intensity=T.MathUtils.lerp(a.hemi,b.hemi,f);sunLight.intensity=T.MathUtils.lerp(a.sun,b.sun,f);
      // Lights fade on at sunset, then fade off before dawn.
      const smooth=(x)=>{x=T.MathUtils.clamp(x,0,1);return x*x*(3-2*x)};const light=smooth((p-.36)/.10)*(1-smooth((p-.79)/.08));lampMaterials.forEach(m=>m.emissiveIntensity=light*1.8);
      const angle=p*Math.PI*2;sun.position.set(-7*Math.cos(angle),7*Math.sin(angle),-8);moon.position.set(7*Math.cos(angle),-7*Math.sin(angle),-8);sun.visible=p<.5;moon.visible=p>=.5;
      document.getElementById('phase').textContent=p<.36?'DAYLIGHT':p<.5?'GOLDEN HOUR':p<.8?'MOONLIGHT':'FIRST LIGHT';document.getElementById('progress').style.width=(p*100)+'%';
    }
  }
  const cycle=new DayNightCycle();const speedButton=document.getElementById('speed');function toggleSpeed(){cycle.speed=cycle.speed===1?3:1;speedButton.textContent=cycle.speed+'×';speedButton.setAttribute('aria-label',cycle.speed===1?'Speed up day and night cycle':'Return day and night cycle to normal speed');}speedButton.addEventListener('click',toggleSpeed);window.addEventListener('keydown',e=>{if(e.key.toLowerCase()==='f'&&!e.repeat)toggleSpeed();});
  let azimuth=.65,targetAzimuth=.65,dragging=false,lastX=0;
  host.addEventListener('pointerdown',e=>{dragging=true;lastX=e.clientX;host.setPointerCapture(e.pointerId);});host.addEventListener('pointermove',e=>{if(!dragging)return;targetAzimuth-=(e.clientX-lastX)*.008;lastX=e.clientX;});host.addEventListener('pointerup',()=>dragging=false);host.addEventListener('pointercancel',()=>dragging=false);
  function resize(){const w=host.clientWidth,h=host.clientHeight;renderer.setSize(w,h,false);camera.aspect=w/h;camera.fov=w/h<1.25?43:35;camera.updateProjectionMatrix();}
  window.addEventListener('resize',resize);resize();
  let previous=performance.now(),elapsed=0;
  function animate(now){requestAnimationFrame(animate);const dt=Math.min((now-previous)/1000,.05);previous=now;elapsed+=dt;cycle.update(dt);leaves.update(dt,elapsed);island.position.y=Math.sin(elapsed*.8)*.11;island.rotation.y=Math.sin(elapsed*.25)*.018;clouds.position.y=Math.sin(elapsed*.65+.6)*.1;azimuth+=(targetAzimuth-azimuth)*(1-Math.exp(-dt*8));
    const radius=12.8;camera.position.set(Math.sin(azimuth)*radius,7.1,Math.cos(azimuth)*radius);camera.lookAt(0,.55,0);
    // Offset the composition to make room for the editorial introduction.
    const aspect=host.clientWidth/host.clientHeight;camera.setViewOffset(host.clientWidth,host.clientHeight,-host.clientWidth*(aspect<1.1?.08:.17),0,host.clientWidth,host.clientHeight);
    renderer.render(scene,camera);
  }
  requestAnimationFrame(animate);
})();
