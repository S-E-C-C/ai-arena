'use strict';
const canvas = document.querySelector('#scene');
const ctx = canvas.getContext('2d');
const W = 1200, H = 600;
const rand = (a,b) => a + Math.random() * (b-a);
const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
const lerp = (a,b,t) => a+(b-a)*t;
function color(a,b,t){return `rgb(${a.map((v,i)=>Math.round(lerp(v,b[i],t))).join(',')})`;}
function ellipse(x,y,rx,ry,fill){ctx.fillStyle=fill;ctx.beginPath();ctx.ellipse(x,y,rx,ry,0,0,Math.PI*2);ctx.fill();}
function path(fill, points){ctx.fillStyle=fill;ctx.beginPath();ctx.moveTo(...points[0]);for(let i=1;i<points.length;i++)ctx.lineTo(...points[i]);ctx.closePath();ctx.fill();}
function resize(){const r=canvas.getBoundingClientRect(), d=Math.min(devicePixelRatio||1,2);canvas.width=Math.max(1,Math.round(r.width*d));canvas.height=Math.max(1,Math.round(r.height*d));}
window.addEventListener('resize',resize);resize();
class SeasonManager {
 constructor(){this.wet=false;this.mix=0;this.timer=0;}
 toggle(){this.wet=!this.wet;this.timer=0;document.querySelector('#seasonName').textContent=this.wet?'Wet season':'Dry season';document.querySelector('.season-symbol').textContent=this.wet?'❋':'✺';}
 update(dt){this.timer+=dt;if(this.timer>=60)this.toggle(); // Exponential interpolation gives a smooth transition without resetting the world.
 this.mix += ((this.wet?1:0)-this.mix)*Math.min(1,dt*.35);document.querySelector('#seasonProgress').style.width=(this.timer/60*100)+'%';}
}
class ParticleSystem {
 constructor(max=550){this.pool=Array.from({length:max},()=>({active:false}));this.cursor=0;this.count=0;}
 clear(){for(const p of this.pool)p.active=false;this.count=0;}
 spawn(x,y,vx,vy,life,size,type){for(let n=0;n<this.pool.length;n++){const i=(this.cursor+n)%this.pool.length,p=this.pool[i];if(!p.active){Object.assign(p,{active:true,x,y,vx,vy,life,maxLife:life,size,type});this.cursor=(i+1)%this.pool.length;this.count++;return;}}}
 update(dt){for(const p of this.pool){if(!p.active)continue;p.x+=p.vx*dt;p.y+=p.vy*dt;p.life-=dt;if(p.life<=0||p.y>H+20||p.x< -50||p.x>W+50){p.active=false;this.count--;}}}
 draw(){ctx.lineWidth=1.3;for(const p of this.pool){if(!p.active)continue;ctx.globalAlpha=Math.min(1,p.life*2)*(p.type==='rain'?.48:.75);if(p.type==='rain'){ctx.strokeStyle='#d9e9e2';ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(p.x-p.vx*.035,p.y-p.vy*.035);ctx.stroke();}else{ellipse(p.x,p.y,p.size,p.size,p.type==='snow'?'#fffdf0':'#d7bf80');}}ctx.globalAlpha=1;}
}
class Animal {
 constructor(type,x,y,scale,speed){Object.assign(this,{type,x,y,scale,speed,phase:rand(0,6),state:'walk',stateTime:rand(2,8),lift:0});}
 update(dt,season,weather){this.phase+=dt*(this.state==='walk'?5:1.5);this.stateTime-=dt;if(this.stateTime<=0){let chance=Math.random();this.state=chance<.18?(this.type==='leopard'?'climb':this.type==='elephant'?'drink':'rest'):'walk';this.stateTime=this.state==='walk'?rand(4,10):rand(1.5,3.5);}
 const wet=season.mix;let factor=lerp(.83,1.18,wet);if(weather==='rain'||weather==='heavy')factor*=this.type==='elephant'?1.13:.78;if(weather==='thunder'||weather==='tornado')factor*=1.38;if(weather==='snow')factor*=.75;
 // Dry-season herds keep a tighter formation through a shared speed; wet animals roam more freely.
 if(this.state==='walk')this.x+=this.speed*factor*dt;else this.x+=this.speed*.08*dt;
 this.lift=lerp(this.lift,this.state==='climb'?36:0,Math.min(1,dt*1.8));if(this.x>W+100)this.x=-100;
 }
 draw(){ctx.save();ctx.translate(this.x,this.y-this.lift);ctx.scale(this.scale,this.scale);const walk=this.state==='walk'?Math.sin(this.phase)*5:0;ellipse(0,5+this.lift/this.scale,42,5,'#433e2d35');if(this.type==='elephant')this.elephant(walk);else if(this.type==='lion')this.lion(walk);else this.leopard(walk);ctx.restore();}
 legs(walk,col,coords){ctx.strokeStyle=col;ctx.lineWidth=8;ctx.lineCap='round';for(let i=0;i<coords.length;i++){ctx.beginPath();ctx.moveTo(coords[i],-17);ctx.lineTo(coords[i]+(i%2?walk:-walk),1);ctx.stroke();}}
 elephant(w){this.legs(w,'#666b5d',[-26,-8,16,29]);ellipse(-3,-37,43,29,'#818576');ellipse(30,-39,22,23,'#818576');ellipse(21,-39,15,21,'#707568');ctx.strokeStyle='#818576';ctx.lineWidth=11;ctx.lineCap='round';ctx.beginPath();ctx.moveTo(44,-36);if(this.state==='drink'){ctx.quadraticCurveTo(52,-6,62,-15);ctx.quadraticCurveTo(69,-20,66,-28);}else{ctx.quadraticCurveTo(50,-10,56,-8);ctx.quadraticCurveTo(60,-7,60,-13);}ctx.stroke();ctx.strokeStyle='#e9dfc3';ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(43,-27);ctx.quadraticCurveTo(53,-22,54,-31);ctx.stroke();ellipse(40,-43,1.5,1.5,'#292e28');ctx.strokeStyle='#666b5d';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(-43,-41);ctx.quadraticCurveTo(-53,-30,-51,-19);ctx.stroke();}
 lion(w){this.legs(w,'#a87849',[-24,-10,13,25]);ellipse(-3,-27,35,17,'#c5965d');ctx.strokeStyle='#a87849';ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(-35,-30);ctx.quadraticCurveTo(-48,-22,-51,-32);ctx.stroke();ellipse(-51,-33,3,4,'#6f503b');ellipse(25,-31,20,21,'#946840');ellipse(32,-31,13,12,'#d4aa70');ellipse(38,-29,6,5,'#dfbc8b');ellipse(34,-34,1.5,1.5,'#382d25');ellipse(22,-47,4,4,'#946840');}
 leopard(w){this.legs(w,'#ac8654',[-25,-12,13,24]);ellipse(-3,-25,34,13,'#cda36c');ellipse(31,-29,11,9,'#cda36c');ellipse(37,-27,5,4,'#e6c699');ellipse(32,-38,3,3,'#8a653d');ellipse(35,-31,1.3,1.3,'#382d25');ctx.strokeStyle='#a27a49';ctx.lineWidth=4;ctx.beginPath();ctx.moveTo(-35,-26);ctx.quadraticCurveTo(-51,-18,-54,-32);ctx.stroke();ctx.fillStyle='#765b3e';for(let i=0;i<14;i++){let x=-25+(i*17%53),y=-32+(i*11%15);ellipse(x,y,2,1.7,'#765b3e');}}
}
class Lion extends Animal{constructor(x,y){super('lion',x,y,.9,13)}}
class Elephant extends Animal{constructor(x,y){super('elephant',x,y,1.15,10)}}
class Leopard extends Animal{constructor(x,y){super('leopard',x,y,.72,21)}}
class WeatherManager {
 constructor(particles){this.type='sunny';this.particles=particles;this.emit=0;this.flash=0;this.bolt=null;this.lightningTimer=4;this.tornadoX=800;this.puddle=0;}
 set(type){this.type=type;this.particles.clear();this.emit=0;this.flash=0;this.bolt=null;document.querySelectorAll('.weather').forEach(b=>{let active=b.dataset.weather===type;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));});const labels={sunny:'☀  SUNNY SKIES',rain:'☂  LIGHT RAIN',heavy:'☔  HEAVY RAIN',snow:'❄  SNOWFALL',thunder:'ϟ  THUNDERSTORM',tornado:'≋  TORNADO'};document.querySelector('#sceneWeather').textContent=labels[type];}
 update(dt,animals){let type=this.type;this.puddle=clamp(this.puddle+((['rain','heavy','thunder'].includes(type))?dt*.08:-dt*.04),0,1);let rate={sunny:0,rain:95,heavy:220,snow:60,thunder:170,tornado:65}[type];this.emit+=rate*dt;while(this.emit>=1){this.emit--;if(type==='tornado'){let a=rand(0,Math.PI*2),r=rand(15,100),y=rand(225,480);this.particles.spawn(this.tornadoX+Math.cos(a)*r,y,Math.sin(a)*40,-rand(20,65),rand(.5,1.4),rand(1,3),'dust');}else if(type==='snow')this.particles.spawn(rand(0,W),-5,rand(-15,15),rand(35,65),12,rand(1,3),'snow');else this.particles.spawn(rand(0,W),-5,rand(-90,-55),rand(420,600),2,1,'rain');}this.particles.update(dt);
 if(type==='tornado'){// Chase the nearest animal slowly, preserving the animals' independent movement.
 let target=animals.reduce((a,b)=>Math.abs(b.x-this.tornadoX)<Math.abs(a.x-this.tornadoX)?b:a);this.tornadoX+=clamp(target.x-this.tornadoX,-42*dt,42*dt);}
 if(type==='thunder'){this.lightningTimer-=dt;if(this.lightningTimer<=0){this.lightningTimer=rand(3,7); // Build safe horizontal intervals from every animal's current position, including a generous body and motion margin.
 let candidates=[];for(let x=35;x<W-35;x+=12){if(animals.every(a=>Math.abs(a.x-x)>110))candidates.push(x);}if(candidates.length){let x=candidates[Math.floor(Math.random()*candidates.length)];this.bolt={x,y:rand(240,300)};this.flash=.2;}}}else this.lightningTimer=3;this.flash=Math.max(0,this.flash-dt);
 }
 drawBehind(){if(this.puddle>0){ctx.globalAlpha=this.puddle*.35;ellipse(300,525,75,7,'#a5c8c1');ellipse(820,563,115,8,'#a5c8c1');ellipse(1060,500,50,5,'#a5c8c1');ctx.globalAlpha=1;}}
 drawFront(){if(this.type==='tornado'){ctx.save();ctx.translate(this.tornadoX,0);for(let i=0;i<11;i++){let y=220+i*23,w=115-i*9;ctx.strokeStyle=`rgba(103,98,76,${.19+i*.018})`;ctx.lineWidth=12;ctx.beginPath();ctx.ellipse(Math.sin(Date.now()/400+i)*8,y,Math.max(12,w),10,0,0,Math.PI*2);ctx.stroke();}ctx.restore();}this.particles.draw();if(this.flash>0&&this.bolt){ctx.fillStyle=`rgba(255,255,231,${this.flash*1.2})`;ctx.fillRect(0,0,W,H);let x=this.bolt.x,y=this.bolt.y;ctx.strokeStyle='#fffce3';ctx.lineWidth=4;ctx.shadowBlur=15;ctx.shadowColor='#fff';ctx.beginPath();ctx.moveTo(x-20,0);ctx.lineTo(x+5,y*.35);ctx.lineTo(x-12,y*.55);ctx.lineTo(x+8,y*.75);ctx.lineTo(x,y);ctx.stroke();ctx.shadowBlur=0;}}
}
const season=new SeasonManager(), particles=new ParticleSystem(), weather=new WeatherManager(particles);
const animals=[new Elephant(180,434),new Elephant(105,449),new Lion(470,492),new Lion(402,504),new Leopard(720,545),new Leopard(900,565)];
const trees=[{x:170,y:383,s:1.08},{x:440,y:369,s:.66},{x:990,y:381,s:1.35},{x:1125,y:372,s:.65}];
function tree(x,y,s){ctx.save();ctx.translate(x,y);ctx.scale(s,s);ctx.strokeStyle='#594c35';ctx.lineWidth=8;ctx.lineCap='round';ctx.beginPath();ctx.moveTo(0,0);ctx.quadraticCurveTo(3,-65,-5,-133);ctx.moveTo(-3,-90);ctx.lineTo(-39,-127);ctx.moveTo(-3,-101);ctx.lineTo(36,-139);ctx.stroke();ellipse(-8,-140,65,15,'#6d7350');ellipse(-46,-131,42,12,'#757c54');ellipse(37,-143,43,13,'#626e4b');ellipse(-12,-148,40,10,'#7d835b');ctx.restore();}
function landscape(t){const wet=season.mix,storm=['heavy','thunder','tornado'].includes(weather.type),rain=weather.type==='rain';let sky=ctx.createLinearGradient(0,0,0,430);sky.addColorStop(0,storm?'#888e81':color([217,164,113],[157,186,173],wet));sky.addColorStop(.65,storm?'#b3ad91':color([241,203,145],[208,213,174],wet));sky.addColorStop(1,storm?'#d2c6a0':color([245,220,166],[224,225,185],wet));ctx.fillStyle=sky;ctx.fillRect(0,0,W,H);
 // Sun and atmospheric haze sit behind distant hills.
 if(!storm){ctx.globalAlpha=rain?.25:.65;ellipse(840,120,53,53,'#f7e6b4');ctx.globalAlpha=1;}
 ctx.fillStyle='rgba(255,246,218,.14)';for(let i=0;i<4;i++){let x=((i*350+t*3)%1500)-150;ellipse(x,65+i%2*36,90,11,'rgba(255,248,225,.12)');ellipse(x+40,58+i%2*36,60,12,'rgba(255,248,225,.12)');}
 path(color([186,169,135],[151,174,153],wet),[[0,337],[110,295],[200,321],[310,279],[403,317],[508,291],[620,325],[725,286],[835,316],[954,270],[1100,317],[1200,290],[1200,410],[0,410]]);
 path(color([166,155,120],[129,155,126],wet),[[0,367],[120,337],[230,360],[340,333],[470,355],[590,329],[710,354],[820,325],[950,358],[1060,332],[1200,350],[1200,430],[0,430]]);
 ctx.fillStyle=color([190,168,112],[139,166,117],wet);ctx.fillRect(0,365,W,235);
 path(color([205,177,111],[155,174,117],wet),[[0,410],[140,394],[275,412],[425,391],[580,414],[730,396],[880,416],[1030,391],[1200,407],[1200,600],[0,600]]);
 path(color([197,157,92],[139,160,99],wet),[[0,493],[154,475],[306,491],[458,465],[610,492],[781,469],[950,494],[1100,470],[1200,481],[1200,600],[0,600]]);
 // A pale winding track adds depth through the foreground.
 ctx.fillStyle=color([218,190,133],[183,190,139],wet);ctx.beginPath();ctx.moveTo(525,389);ctx.bezierCurveTo(590,425,405,465,548,510);ctx.bezierCurveTo(645,544,748,565,797,600);ctx.lineTo(1010,600);ctx.bezierCurveTo(850,545,677,526,651,493);ctx.bezierCurveTo(613,448,675,425,564,389);ctx.fill();
 trees.forEach(o=>tree(o.x,o.y,o.s));
 // Deterministic grass avoids allocating decorative particles each frame.
 ctx.strokeStyle=wet>.5?'#7d975f':'#aa8954';ctx.lineWidth=1.5;for(let i=0;i<120;i++){let x=(i*173)%1200,y=405+(i*83)%190, sway=Math.sin(t*1.5+i)*2;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x-3+sway,y-5-(i%4));ctx.moveTo(x,y);ctx.lineTo(x+4+sway,y-7-(i%5));ctx.stroke();}
 if(storm){ctx.fillStyle='rgba(57,66,62,.16)';ctx.fillRect(0,0,W,H);}else if(rain){ctx.fillStyle='rgba(92,111,102,.09)';ctx.fillRect(0,0,W,H);}
}
let last=0,time=0;function frame(timestamp){let dt=last?Math.min((timestamp-last)/1000,.05):0;last=timestamp;time+=dt;season.update(dt);animals.forEach(a=>a.update(dt,season,weather.type));weather.update(dt,animals);ctx.setTransform(canvas.width/W,0,0,canvas.height/H,0,0);landscape(time);weather.drawBehind();animals.slice().sort((a,b)=>a.y-b.y).forEach(a=>a.draw());weather.drawFront();requestAnimationFrame(frame);}requestAnimationFrame(frame);
document.querySelectorAll('.weather').forEach(button=>button.addEventListener('click',()=>weather.set(button.dataset.weather)));
document.querySelector('#seasonButton').addEventListener('click',()=>season.toggle());
window.addEventListener('keydown',e=>{if(e.target instanceof HTMLButtonElement)return;const keys=['sunny','rain','heavy','snow','thunder','tornado'];if(e.key>='1'&&e.key<='6')weather.set(keys[Number(e.key)-1]);if(e.key.toLowerCase()==='s')season.toggle();});
