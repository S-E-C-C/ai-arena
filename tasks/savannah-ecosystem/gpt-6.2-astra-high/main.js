'use strict';
(() => {
const $ = s => document.querySelector(s);
const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
const lerp = (a,b,t) => a+(b-a)*t;
const rand = (a,b) => a+Math.random()*(b-a);
const TAU = Math.PI*2;
function randomSeed(seed) {
  return () => { seed=(Math.imul(seed,1664525)+1013904223)>>>0; return seed/4294967296; };
}
function mix(a,b,t) {
  const x=parseInt(a.slice(1),16), y=parseInt(b.slice(1),16);
  const c=n=>Math.round(lerp((x>>n)&255,(y>>n)&255,t));
  return 'rgb('+c(16)+','+c(8)+','+c(0)+')';
}
function rect(c,col,x,y,w,h) {
  c.fillStyle=col;c.fillRect(Math.round(x),Math.round(y),Math.round(w),Math.round(h));
}
function poly(c,col,pts) {
  c.fillStyle=col;c.beginPath();
  for(let i=0;i<pts.length;i+=2) {
    if(i)c.lineTo(Math.round(pts[i]),Math.round(pts[i+1]));
    else c.moveTo(Math.round(pts[i]),Math.round(pts[i+1]));
  }
  c.closePath();c.fill();
}
function line(c,col,x,y,u,v,width=1) {
  const n=Math.max(Math.abs(u-x),Math.abs(v-y),1);
  c.fillStyle=col;
  for(let i=0;i<=n;i++)c.fillRect(Math.round(lerp(x,u,i/n)),Math.round(lerp(y,v,i/n)),width,width);
}
function layer(w,h) {
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d');ctx.imageSmoothingEnabled=false;return ctx;
}
function icon(canvas,id) {
  const small=['sliders','season','pause','play','expand','collapse'].includes(id);
  const n=small?16:28;canvas.width=canvas.height=n;
  const c=canvas.getContext('2d'), r=(...a)=>rect(c,...a), p=(...a)=>poly(c,...a);
  const amber='#ffc369',cream='#ffe09a',slate='#7889a5',aqua='#83badd';
  function sun(x,y,rad) {
    for(let i=-rad;i<=rad;i++){
      const d=Math.floor(Math.sqrt(rad*rad-i*i));
      r(i<1?'#ffdc8b':'#f1ab52',x-d,y+i,2*d+1,1);
    }
    for(let i=0;i<8;i++){const m=i*Math.PI/4;line(c,amber,x+Math.cos(m)*(rad+3),y+Math.sin(m)*(rad+3),x+Math.cos(m)*(rad+5),y+Math.sin(m)*(rad+5),2);}
  }
  function cloud(dark=false) {
    p(dark?'#6c6f88':'#92a7bd',[3,10,6,10,6,7,10,7,10,4,16,4,16,6,20,6,20,9,24,9,24,12,26,12,26,16,23,18,4,18,2,16,2,12,3,12]);
    p(dark?'#a1a2b3':'#d1d8db',[4,10,7,10,7,8,11,8,11,5,16,5,16,7,19,7,19,10,22,10,22,12,16,12,16,10,10,10,10,12,4,12]);
    r(dark?'#525c78':'#71839e',5,16,18,2);
  }
  if(id==='brand') {
    r('#f9b865',1,1,26,26);r('#ef9552',3,15,22,10);
    p('#26282c',[1,21,7,15,11,19,15,15,20,21,24,18,27,21,27,27,1,27]);
    r('#25282e',16,7,5,1);r('#25282e',14,8,9,3);r('#25282e',15,11,7,1);
    r('#25282e',2,12,8,1);r('#25282e',4,10,5,1);
  } else if(id==='sunny')sun(13,13,6);
  else if(id==='dry'){
    p('#d6994e',[12,24,12,7,15,3,16,7,14,22,20,13,24,11,20,19,16,24]);p(cream,[10,24,3,12,4,8,9,13,12,22,8,7,9,3,12,10,13,24]);
  } else if(id==='wet'){
    p('#7d9fb3',[14,2,18,9,23,16,23,21,19,25,11,25,6,21,6,16,10,10]);r('#bad9db',9,17,2,5);r('#bad9db',11,21,3,2);
  } else if(['rain','heavy','storm'].includes(id)) {
    cloud(id!=='rain');
    if(id==='storm')p('#ffd176',[14,13,21,13,17,19,21,19,11,28,14,21,10,21]);
    else for(let j=0;j<(id==='heavy'?5:3);j++)line(c,j%2?aqua:'#71a3d5',5+j*(id==='heavy'?4:7),19+j%2,3+j*(id==='heavy'?4:7),22+j%2+(id==='heavy'?2:0),2);
  } else if(id==='snow') {
    for(let i=0;i<6;i++){let a=i*Math.PI/3+Math.PI/2,x=Math.cos(a),y=Math.sin(a);line(c,'#c4e0e9',13,13,13+11*x,13+11*y,2);
      for(let s of [-1,1])line(c,'#8fbed3',13+6*x,13+6*y,13+8*x+s*3*y,13+8*y-s*3*x,2);}
  } else if(id==='tornado'){
    [[2,4,24],[4,7,20],[3,10,19],[8,13,14],[10,16,10],[9,19,8],[8,22,5],[6,24,4]].forEach(([x,y,w],i)=>{r(i%2?'#968aa5':'#c4b4cb',x,y,w,2);r('#756e8a',x+w-3,y+1,3,1);});
  } else if(id==='pause'){r('#dadbdc',4,3,3,10);r('#dadbdc',10,3,3,10);}
  else if(id==='play')p(cream,[4,2,13,8,4,14]);
  else if(id==='expand'||id==='collapse'){
    for(let i of [0,1])for(let j of [0,1]){let x=i?9:2,y=j?9:2;r('#d0d0d3',x,(j===1)===(id==='expand')?y+4:y,5,2);r('#d0d0d3',(i===1)===(id==='expand')?x+4:x,y,2,5);}
  } else if(id==='sliders'){for(let i=0;i<3;i++){r(amber,1,3+i*5,14,1);r(amber,[4,10,6][i],1+i*5,3,5);}}
  else if(id==='season'){p(amber,[2,8,2,4,4,4,4,2,10,2,12,4,14,4,14,1,16,1,16,7,10,7,10,5,12,5,10,4,5,4,4,6,4,8]);p(amber,[0,9,6,9,6,11,4,11,6,13,11,13,13,11,13,9,15,9,15,12,12,15,5,15,2,12,2,15,0,15]);}
}
document.querySelectorAll('[data-icon]').forEach(el=>icon(el,el.dataset.icon));

const TYPES={
  sunny:{name:'Sunny',speed:1,shade:0,wind:.3,rate:5},
  rain:{name:'Rain',speed:1.19,shade:.43,wind:1.3,rate:95},
  heavy:{name:'Heavy Rain',speed:1.48,shade:.73,wind:2.3,rate:260},
  snow:{name:'Snow',speed:.64,shade:.32,wind:.8,rate:52},
  storm:{name:'Thunderstorm',speed:1.7,shade:.92,wind:3.5,rate:215},
  tornado:{name:'Tornado',speed:1.85,shade:.68,wind:4,rate:110}
};
class SeasonManager {
  constructor(){this.name='dry';this.wet=0;this.remaining=60;}
  select(name){this.name=name;this.remaining=60;this.onchange?.();}
  toggle(){this.select(this.name==='dry'?'wet':'dry');}
  update(dt){
    this.remaining-=dt;if(this.remaining<=0)this.toggle();
    // Interpolate from the current palette, including when a transition is reversed.
    this.wet=lerp(this.wet,Number(this.name==='wet'),1-Math.exp(-dt*1.15));
  }
}
const skyDry=['#292941','#514169','#9e6383','#e18a83','#ffb579','#ffd08b'];
const skyWet=['#283b56','#4f607b','#a48c99','#d8ac9b','#f9cb9d','#e9c991'];
const skyStorm=['#232b3d','#3d485d','#606679','#82808e','#a09a9c','#b9aa99'];
const landDry=['#ac8152','#b08a53','#a07a45','#a28149','#907342','#806638','#705833','#5e4c30'];
const landWet=['#869557','#8b9754','#7d8c4e','#788c50','#667b48','#597447','#4e6440','#43563a'];
const landStorm=['#7e785b','#77745a','#6e6d56','#686850','#61624e','#585b49','#525444','#484b3e'];
function color3(a,b,d,wet,shade) {
  let x=parseInt(a.slice(1),16),y=parseInt(b.slice(1),16),z=parseInt(d.slice(1),16);
  const q=n=>Math.round(lerp(lerp((x>>n)&255,(y>>n)&255,wet),(z>>n)&255,shade));
  return 'rgb('+q(16)+','+q(8)+','+q(0)+')';
}
// A seeded acacia grows forked angular branches and shallow, overlapping crowns.
function acacia(c,x,y,height,seed,far=false,wet=0) {
  let rng=randomSeed(seed);c.save();c.translate(Math.round(x),Math.round(y));c.scale(height/100,height/100);
  const wood=far?'#675957':'#403b3b',lit=far?'#87705e':'#77604c';
  const dark=far?'#686361':mix('#343c39','#2e4039',wet),mid=far?'#7b736a':mix('#4e5141','#405a44',wet);
  const hi=far?'#8d8071':mix('#686447','#59704a',wet);
  let bend=(rng()-.5)*16;
  poly(c,wood,[-10,0,-5,-4,-3,-29,bend-5,-50,bend-9,-62,bend-3,-68,bend+3,-50,4,-33,4,-8,9,0]);
  poly(c,lit,[-5,-3,-2,-29,bend-4,-50,bend-6,-60,bend-3,-57,1,-31,0,-8]);
  const tips=[[-63,-65],[-44,-79],[-22,-88],[1,-95],[26,-87],[47,-76],[66,-69]];
  tips.forEach(([xx,yy],idx)=>{
    xx+=rng()*8-4;yy+=rng()*5;let fork=xx*.4,fy=-45-Math.abs(3-idx)*1.6;
    poly(c,wood,[bend-2,-37,fork-2,fy-2,xx*.76,yy+12,xx,yy,xx+3,yy+1,xx*.76+2,yy+17,fork+2,fy+4,bend+1,-32]);
    poly(c,wood,[xx*.67,yy+20,xx-12,yy+6,xx-15,yy-1,xx-10,yy+1,xx-8,yy+4,xx*.7+2,yy+16]);
    line(c,lit,fork,fy,xx*.75,yy+14);
  });
  tips.forEach(([xx,yy],k)=>{
    const w=22+rng()*9;
    for(let j=0;j<13;j++){
      let u=(j-6)/6,xx2=xx+u*w,top=yy-4*(1-u*u)+rng()*3;
      let ww=6+rng()*5,hh=4+rng()*4;
      rect(c,dark,xx2-ww/2,top,ww,hh);
      rect(c,mid,xx2-ww/2,top-2,ww-1,3+rng()*2);
      if(j%2===0)rect(c,hi,xx2-ww/2+1,top-2,3+rng()*3,1.5);
      if((j+k)%4===0)rect(c,dark,xx2,top+hh,3,2);
    }
  });c.restore();
}
class Landscape{
  constructor(){this.key='';this.pan=0;this.pointer=0;}
  resize(w,h){this.w=w;this.h=h;this.sky=layer(w+20,h);this.ground=layer(w+20,h);this.front=layer(w+20,h);this.clouds=layer(w+120,h);this.key='';}
  ensure(wet,shade){
    const key=Math.round(wet*12)+'/'+Math.round(shade*12);
    if(key===this.key)return;this.key=key;
    const w=this.w,h=this.h,c=this.sky, gr=this.ground,fr=this.front;
    [c,gr,fr].forEach(v=>v.clearRect(0,0,w+20,h));
    let rng=randomSeed(9233);
    let grad=c.createLinearGradient(0,0,0,h*.6);
    [0,.25,.49,.71,.88,1].forEach((v,i)=>grad.addColorStop(v,color3(skyDry[i],skyWet[i],skyStorm[i],wet,shade)));
    c.fillStyle=grad;c.fillRect(0,0,w+20,h);
    // Fine stars, tiny crosses and layered horizontal sunset cloud ribbons.
    for(let i=0;i<100;i++){
      const x=rng()*(w+20),y=rng()*h*.4;
      c.globalAlpha=(.25+.62*rng())*(1-y/(h*.47))*(1-shade);
      rect(c,'#fff0ce',x,y,1,1);
      if(i%23===0){rect(c,'#fff0ce',x-1,y,3,1);rect(c,'#fff0ce',x,y-1,1,3);}
    }c.globalAlpha=1;
    const sx=w*.638+8,sy=h*.336,R=Math.min(h*.155,w*.098);
    let glow=c.createRadialGradient(sx,sy,R*.65,sx,sy,R*2.55);glow.addColorStop(0,'rgba(255,175,101,'+(.29*(1-shade))+')');glow.addColorStop(1,'rgba(255,163,99,0)');
    c.fillStyle=glow;c.fillRect(sx-R*2.6,sy-R*2.6,R*5.2,R*5.2);
    for(let i=-Math.floor(R);i<=R;i++){
      let f=(i+R)/(R*2),band=(i+Math.floor(R))%Math.max(4,Math.round(R*.155));
      if(f>.53&&band<Math.max(1,Math.floor((f-.42)*R*.18)))continue;
      let d=Math.floor(Math.sqrt(R*R-i*i));
      rect(c,color3(f<.4?'#ffe394':f<.56?'#ffd185':f<.72?'#ffb174':'#f39571','#ffdcab','#aba49c',wet*.45,shade),sx-d,sy+i,2*d,1);
    }
    for(let i=0;i<27;i++){
      let x=rng()*w,y=h*(.14+rng()*.36),length=w*(.018+rng()*.11);
      c.globalAlpha=.25+rng()*.3;
      rect(c,y<h*.27?'#bc8192':'#ffd39e',x,y,length,1);
      if(i%3===0){rect(c,'#cf91a0',x+length*.2,y-2,length*.5,2);rect(c,'#ecac9d',x-length*.25,y+2,length*.79,1);}
    }c.globalAlpha=1;
    const ridges=[
      [.58,'#b58b9a',[[0,.50],[.09,.43],[.14,.49],[.179,.41],[.194,.375],[.221,.371],[.236,.398],[.245,.402],[.30,.48],[.42,.39],[.49,.46],[.59,.38],[.69,.48],[.77,.4],[.88,.46],[.95,.38],[1,.43]]],
      [.61,'#8d7186',[[0,.48],[.09,.44],[.18,.50],[.26,.46],[.33,.51],[.429,.453],[.442,.414],[.472,.407],[.487,.427],[.502,.429],[.54,.47],[.62,.44],[.70,.49],[.80,.38],[.83,.37],[.89,.43],[.99,.46],[1,.45]]],
      [.63,'#6c6076',[[0,.47],[.07,.51],[.13,.48],[.22,.54],[.32,.47],[.40,.53],[.50,.49],[.58,.54],[.72,.46],[.83,.53],[.93,.45],[1,.49]]]
    ];
    for(let j=0;j<ridges.length;j++){
      let [base,col,points]=ridges[j],pts=[-12,h*base];let top=[];
      for(let x=-12;x<w+24;x+=3){
        let q=clamp(x/w,0,.999),k=0;while(k<points.length-2&&q>points[k+1][0])k++;
        let [a,b]=points[k],[u,v]=points[k+1],y=h*lerp(b,v,(q-a)/(u-a))+Math.sin(x*.13+j)*1.1+rng()*1.7;
        top.push(x,Math.round(y),x+3,Math.round(y));
      }
      poly(gr,mix(col,['#7d7989','#666a7b','#525b6d'][j],shade),pts.concat(top,[w+24,h*base]));
      if(j===1)for(let k=1;k<points.length-1;k++){let [a,b]=points[k];if(b<points[k-1][1])poly(gr,mix('#98798a','#747686',shade),[a*w,b*h+2,(a+.04)*w,(b+.055)*h,(a+.022)*w,(b+.044)*h,(a+.028)*w,(b+.062)*h]);}
    }
    // Irregular strips of pasture overlap towards the viewer.
    const paint=(a,b,d)=>color3(a,b,d,wet,shade);
    const lane=[.556,.584,.615,.662,.719,.79,.876,.954];
    lane.forEach((depth,i)=>{
      const y=h*depth,pts=[-12,h+2];
      for(let x=-12;x<=w+26;x+=4){
        let q=y+Math.sin(x/(w*.17)+i*1.6)*h*.009+Math.sin(x/(w*.09)+i)*h*.004+rng()*1.8;
        pts.push(x,q,x+4,q);
      }
      poly(gr,paint(landDry[i],landWet[i],landStorm[i]),pts.concat([w+26,h+2]));
      for(let k=0;k<120;k++) {
        let x=rng()*(w+20),yy=y+rng()*h*.06+3;
        rect(gr,paint(i<3?'#cd9d63':'#b79654',i<3?'#a4ae6c':'#92a158','#868368'),x,yy,1+rng()*w*.019,1);
      }
    });
    for(let i=0;i<60;i++){
      const x=rng()*(w+16),y=h*(.55+rng()*.047),ht=h*(.009+.015*rng());
      if(i%4===0)acacia(gr,x,y,ht,111+i,true,wet);
      else{rect(gr,paint('#69645c','#61705c','#5a6062'),x,y-ht*.5,1,ht*.5);rect(gr,paint('#77705f','#727d5a','#686b68'),x-ht*.55,y-ht*.6,ht*1.2,ht*.41);}
    }
    // Water forms a broad, stepped basin with intermittent sunlit banks.
    const pond=[.44,.624,.60,.623,.67,.638,.62,.65,.79,.657,.80,.666,.75,.675,.79,.69,.72,.703,.79,.712,.77,.728,.66,.738,.61,.76,.45,.765,.40,.777,.31,.773,.29,.758,.20,.754,.22,.736,.28,.728,.25,.718,.31,.703,.36,.693,.32,.681,.39,.674,.41,.662,.37,.656,.47,.645,.42,.639];
    const pp=pond.map((n,i)=>n*(i%2?h:w)+(i%2?0:8));
    poly(gr,paint('#d7a463','#b6ae73','#8e8a74'),pp.map((v,i)=>i%2?v+3:v));poly(gr,paint('#78938e','#6f9c94','#637d84'),pp);
    gr.save();gr.beginPath();for(let i=0;i<pp.length;i+=2)i?gr.lineTo(pp[i],pp[i+1]):gr.moveTo(pp[i],pp[i+1]);gr.closePath();gr.clip();
    for(let i=0;i<580;i++){
      let x=w*(.18+rng()*.65),y=h*(.62+rng()*.17),lw=2+rng()*w*.03;
      let shine=Math.abs(x/w-.63)<.03+(y/h-.62)*.4;
      rect(gr,shine&&rng()>.25?paint('#f1bd82','#d3c795','#a6a39a'):['#90a59a','#a8b3a0','#687f81','#b6b39a'][i%4],x,y,lw,1+(i%10===0));
    }gr.restore();
    // Clumped grasses and broken strata give the ground texture at several scales.
    let grassColors=[paint('#73663e','#586e40','#555b47'),paint('#af954f','#8ba255','#87866a'),paint('#d1ae64','#adbd70','#a39c76'),paint('#5d5938','#4a653f','#475242')];
    const count=Math.min(1800,w*h/115);
    for(let i=0;i<count;i++){
      let x=rng()*(w+20),y=h*(.59+.42*rng()),d=(y/h-.55)*2+.2;
      if(gr.isPointInPath(x,y))continue;
      let s=(1+rng()*3)*d,col=grassColors[i%4];
      if(i%4){rect(gr,col,x,y,1+rng()*4*d,1);if(i%7===0)rect(gr,col,x+4*d,y-1,2,1);}
      else{line(gr,col,x,y,x-s,y-s);line(gr,col,x+1,y,x+1,y-2*s);line(gr,col,x+2,y,x+2+s,y-s);}
    }
    // Reed beds break up the bank; low rocks have lit upper planes and cast shadows.
    const rocks=[[.049,.735,1.05],[.068,.738,.55],[.364,.779,.65],[.387,.778,.42],[.716,.745,.53],[.834,.769,1.25],[.856,.770,.53],[.919,.865,1.1],[.901,.871,.65],[.269,.842,.5],[.635,.908,.87]];
    for(const [x,y,size] of rocks){
      const s=size*Math.min(w/690,h/285),bx=x*w+8,by=y*h;
      poly(gr,paint('#76613c','#607343','#575747'),[bx-12*s,by,bx-6*s,by-2*s,bx+7*s,by-2*s,bx+12*s,by+1,bx+6*s,by+2,bx-9*s,by+1]);
      poly(gr,paint('#736159','#697168','#5c6062'),[bx-8*s,by,bx-6*s,by-4*s,bx-2*s,by-7*s,bx+4*s,by-6*s,bx+8*s,by-2*s,bx+7*s,by,bx+1*s,by+s]);
      poly(gr,paint('#b49a7c','#a7ad92','#8b9190'),[bx-8*s,by-1*s,bx-6*s,by-4*s,bx-2*s,by-7*s,bx+4*s,by-6*s,bx,by-3*s,bx-6*s,by-2*s]);
    }
    for(const [cx,cy] of [[.212,.747],[.288,.761],[.375,.667],[.732,.711],[.697,.739],[.430,.766]]){
      for(let i=0;i<14;i++){
        const x=w*cx+8+rng()*w*.021,y=h*cy+rng()*2,z=(2+rng()*5)*h/300;
        line(gr,grassColors[0],x,y,x+(rng()-.5)*4,y-z);
        if(i%3===0)rect(gr,paint('#b18b51','#95a063','#70795e'),x,y-z-2,1,2);
      }
    }
    const trees=[[.033,.586,.083],[.208,.594,.065],[.326,.588,.081],[.425,.576,.052],[.581,.581,.05],[.718,.593,.083],[.958,.58,.063],[.793,.61,.114]];
    trees.forEach(([x,y,z],i)=>acacia(gr,x*w+8,y*h,h*z,341+i,true,wet));
    acacia(gr,w*.131+8,h*.659,Math.min(h*.294,w*.115),27,false,wet);
    acacia(gr,w*.886+8,h*.677,Math.min(h*.38,w*.145),620,false,wet);
    // Foreground grasses are painted on a separate parallax plate.
    for(let i=0;i<w*.57;i++) {
      const x=rng()*(w+30)-5, yy=h*(.91+rng()*.12),edge=Math.pow(Math.abs(x/w-.5)*2,3);
      let s=(.6+rng()*2.6)*(1+edge*1.2);
      if(yy<h*.967&&rng()>.14+edge*.45)continue;
      const col=[paint('#484832','#384d36','#39453b'),paint('#615831','#4c633b','#495241'),paint('#87703d','#637c45','#61634b')][i%3];
      for(let j=0;j<6;j++){
        let off=(j-2.5)*s*.8,ht=(3+rng()*4)*s;
        poly(fr,col,[x,yy,x+off*1.8,yy-ht,x+off*.55+1,yy-s,x+3,yy]);
      }
      if(i%12===0){line(fr,'#9c834d',x,yy,x+2*s,yy-7*s);rect(fr,'#b49454',x+2*s,yy-8*s,Math.max(1,s*.65),2*s);}
    }
    const cc=this.clouds;cc.clearRect(0,0,w+120,h);
    // Stepped cirrus banks catch the last light above the distant escarpment.
    const cloudBanks=[[.025,.263,.112],[.263,.215,.105],[.435,.337,.133],[.770,.169,.109],[.896,.317,.108],[.188,.423,.088]];
    cloudBanks.forEach(([x,y,sz],idx)=>{
      const len=w*sz,cy=h*y,cx=w*x+35;
      const thick=Math.max(3,h*(.009+idx%3*.003));
      for(let j=0;j<9;j++){
        const t=j/8,up=Math.sin(t*Math.PI)*thick,dx=cx+len*t;
        rect(cc,paint('#ab7b91','#948995','#686d7f'),dx-len*.09,cy-up,len*.18,up+1);
        rect(cc,paint('#cf92a0','#c3a0a4','#858391'),dx-len*.1,cy+1,len*.2,Math.max(1,2*(1-t)));
      }
      rect(cc,paint('#d9a0a8','#d8b2ad','#99929a'),cx-len*.32,cy+2,len*.93,1);
      rect(cc,paint('#bd879a','#b29baa','#7f7e90'),cx+len*.69,cy-1,len*.59,1);
    });
    this.birds=Array.from({length:8},(_,i)=>({x:.33+i*.015,y:.297-Math.sin(i*.68)*.018+i*.002}));
  }
  draw(c,time,dt,shade){
    this.pan=lerp(this.pan,this.pointer,1-Math.exp(-dt*2));
    const p=this.pan+Math.sin(time*.027)*.25,w=this.w,h=this.h;
    c.drawImage(this.sky.canvas,-8+p,0);
    c.save();c.globalAlpha=.68;c.drawImage(this.clouds.canvas,-35+Math.sin(time*.014)*22+p*.55,0);c.restore();
    // Low, wind-driven streaks drift independently from the hills.
    for(let i=0;i<9;i++){
      let x=((w*(i*.193)+time*(.45+i%3*.15))%(w+90))-40,y=h*(.16+(i%5)*.057);
      c.globalAlpha=.15+shade*.07;
      rect(c,'#ffcfad',x,y,w*(.035+i%3*.018),1);rect(c,'#f4b2a4',x+5,y-2,w*.026,2);
    }c.globalAlpha=1;
    for(const [i,b] of this.birds.entries()){
      let x=((b.x*w+time*1.25)%(w+35))-3,y=b.y*h+Math.sin(time*.6+i)*1.3;
      const wing=Math.sin(time*3+i)>.15?-1:1;
      rect(c,'#534a59',x-2,y+wing,2,1);rect(c,'#534a59',x,y,1,1);rect(c,'#534a59',x+1,y+wing,2,1);
    }
    c.drawImage(this.ground.canvas,-8+p*2,0);
    for(let i=0;i<22;i++){
      const x=w*(.39+(i*.127%1)*.25)+Math.sin(time*1.3+i)*2,y=h*(.686+(i*.173%1)*.041);
      c.globalAlpha=.22+.21*Math.sin(time*1.5+i);
      rect(c,i%3?'#ffe2a6':'#daf0cd',x,y,3+i%7,1);
    }c.globalAlpha=1;
  }
  foreground(c,t,wet,wind){
    c.drawImage(this.front.canvas,-8+this.pan*4,0);
    for(let i=0;i<28;i++){
      let x=this.w*((i*.1731)%1),y=this.h*(.851+(i*.128%1)*.15);
      let sw=Math.sin(t*(1.3+wind*.6)+i)*1.5;
      line(c,wet>.5?'#839357':'#ac8e4b',x,y,x-1+sw,y-4-i%4);
      line(c,wet>.5?'#7a8851':'#928143',x+1,y,x+3+sw,y-3);
    }
  }
}
// Sprites use a local ground origin. Limbs, trunk, tail and body animate independently.
class Animal {
  constructor(species,id,x,lane,size,speed){
    this.species=species;this.id=id;this.x=-.15;this.depth=lane;this.size=size;this.speed=speed;
    this.entryTime=-(x+.15)/speed;this.state='Walking';this.phase=id*1.9;this.timer=8+id*2.1;
    this.bounds={l:0,r:0,t:0,b:0};
    this.elevation=0;this.stateTime=0;this.baseLane=lane;this.climbCooldown=0;
    this.sprite=layer(102,72);this.lastFrame='';
  }
  enter(worldAge){
    // Pre-roll the animals' left-edge entrances so the live view opens on an established herd.
    this.x=-.15+Math.max(0,worldAge-this.entryTime)*this.speed;
  }
  setState(state,seconds){this.state=state;this.timer=seconds;this.stateTime=0;}
  choose(){this.setState('Walking',rand(10,19));}
  update(dt,world){
    const {season,weather,animals}=world, wet=season.wet,mode=weather.mode;
    const alarm=['storm','tornado'].includes(mode);
    this.timer-=dt;this.stateTime+=dt;this.climbCooldown=Math.max(0,this.climbCooldown-dt);
    if(alarm&&['Resting','Drinking','Browsing','Patrolling'].includes(this.state))this.setState('Walking',rand(4,9));
    if(this.timer<=0)this.choose(world);
    let pace=this.speed*TYPES[mode].speed*(.88+.32*wet);
    if(this.species!=='Leopard'){
      const mate=animals.find(a=>a.species===this.species&&a!==this);
      if(mate){
        // Cyclic distance preserves pair spacing across the re-entry boundary.
        const span=1.27,delta=((mate.x-this.x+span*1.5)%span)-span*.5;
        const spacing=(this.id%2===0?1:-1)*(.084+.048*wet);
        pace*=clamp(1+(delta-spacing)*(alarm?9:5),.55,1.65);
        this.depth=lerp(this.depth,this.baseLane+(1-wet)*(.012*(this.id%2?1:-1)),1-Math.exp(-dt*.8));
      }
    }else if(mode==='tornado'&&Math.abs(weather.funnel-this.x)<.24)pace*=1.45;
    let movement=({Resting:0,Drinking:.06,Browsing:.25,Patrolling:.66,Stalking:.57,Climbing:0,Descending:0,Perched:0})[this.state]??1;
    this.x+=pace*movement*dt;
    this.phase+=dt*(this.species==='Elephant'?2.2:3.2)*(movement>.1?TYPES[mode].speed:0);
    if(this.x>1.13){this.x-=1.27;this.setState('Walking',rand(6,12));this.elevation=0;}
    this.climb(dt,world);
  }
  climb(){}
  geometry(w,h){
    const scale=Math.min(w/565,h/219)*this.size;
    this.scale=scale;this.screenX=this.x*w;this.screenY=this.depth*h-this.elevation;
    const [left,right,top]=this.extent;
    this.bounds.l=this.screenX+left*scale-2;this.bounds.r=this.screenX+right*scale+2;
    this.bounds.t=this.screenY-top*scale-2;this.bounds.b=this.screenY+2;
  }
  draw(c,t){
    const phase=Math.round(this.phase*5)/5,pose=Math.floor(t*7);
    let key=phase+'|'+this.state+'|'+pose;
    if(this.lastFrame!==key){
      this.lastFrame=key;const s=this.sprite;s.clearRect(0,0,102,72);s.save();s.translate(49,65);this.paint(s,phase,t);s.restore();
    }
    const h=this.sprite.canvas.height*this.scale,w=this.sprite.canvas.width*this.scale;
    c.save();c.globalAlpha=.29;
    poly(c,'#39332c',[this.screenX-w*.32,this.depth*this.worldHeight-1,this.screenX-w*.23,this.depth*this.worldHeight-2*this.scale,this.screenX+w*.25,this.depth*this.worldHeight-2*this.scale,this.screenX+w*.34,this.depth*this.worldHeight,this.screenX+w*.22,this.depth*this.worldHeight+2*this.scale,this.screenX-w*.25,this.depth*this.worldHeight+2*this.scale]);c.restore();
    c.drawImage(this.sprite.canvas,Math.round(this.screenX-49*this.scale),Math.round(this.screenY-65*this.scale),Math.round(w),Math.round(h));
  }
}
class Elephant extends Animal{
  constructor(id,x,lane,size){super('Elephant',id,x,lane,size,.0048);this.extent=[-43,47,57];}
  choose(world){
    if(this.state!=='Walking'||['storm','tornado'].includes(world.weather.mode))return this.setState('Walking',rand(9,18));
    let near=this.x>.25&&this.x<.77;
    this.setState(near&&Math.random()<.77-.25*world.season.wet?'Drinking':'Browsing',rand(2.4,4.5));
  }
  paint(c,f,t){
    const p=(col,...a)=>poly(c,col,a),r=(...a)=>rect(c,...a);
    const edge='#494453',deep='#625a69',skin='#918795',light='#aaa0aa',hi='#c2afad';
    const bob=Math.round(Math.sin(f*2)*.65);c.translate(0,bob);
    function leg(x,y,phase,far) {
      let s=Math.round(Math.sin(phase)*3),lift=Math.max(0,Math.round(-Math.cos(phase)*1.7));
      p(far?'#55505e':deep,x-5,y,x+6,y-1,x+5,y+9,x+2+s,-4-lift,x+4+s,-3-lift,x+4+s,-lift,x-5+s,-lift,x-6+s,-3-lift,x-4,y+7);
      if(!far){p(skin,x-4,y,x+1,y,x+1,y+9,x-1+s,-3-lift,x-4+s,-3-lift);r(light,x-4+s,-2-lift,2,2);r(light,x-1+s,-2-lift,2,2);}
    }
    leg(-18,-23,f+Math.PI,true);leg(13,-25,f,true);
    const tail=Math.round(Math.sin(f)*2);
    line(c,edge,-25,-37,-34,-29,2);line(c,deep,-34,-29,-36+tail,-14,2);p(edge,-36+tail,-16,-34+tail,-14,-36+tail,-8,-39+tail,-10);
    leg(-22,-24,f,false);leg(12,-25,f+Math.PI,false);
    p(edge,-31,-26,-31,-38,-28,-46,-21,-50,-10,-52,2,-51,14,-48,21,-44,24,-32,20,-21,12,-16,2,-16,-5,-17,-16,-16,-23,-18,-28,-21);
    p(skin,-29,-28,-29,-38,-25,-45,-18,-48,-10,-50,2,-49,13,-46,20,-42,22,-32,17,-23,6,-19,-4,-19,-16,-18,-24,-21);
    p(light,-27,-41,-23,-46,-14,-48,-4,-49,6,-47,12,-44,4,-45,-5,-46,-14,-45,-20,-44);
    p('#817988',-27,-27,-25,-23,-15,-20,-5,-21,8,-23,12,-27,18,-31,20,-28,15,-20,4,-17,-8,-18,-20,-17,-26,-20);
    r('#b6a4a7',-18,-48,10,1);r(deep,-24,-31,1,5);r('#7c7380',-22,-29,1,4);
    const drink=this.state==='Drinking',raise=this.state==='Browsing';
    c.save();c.translate(0,drink?2:0);
    p(deep,10,-45,15,-51,24,-52,30,-49,34,-43,36,-31,32,-25,25,-24,18,-29);
    p(light,17,-46,18,-49,24,-50,29,-47,33,-42,34,-33,31,-28,26,-27,20,-32);
    const curl=raise?Math.sin(t*3)*2:Math.sin(t*2)*1.4;
    if(raise){
      p(skin,30,-37,36,-36,37,-24,40,-21,43,-22,44,-30+curl,48,-30+curl,48,-21,45,-16,39,-14,34,-17,31,-24);
      r(hi,44,-30+curl,4,2);
    }else{
      let ex=drink?39:36+curl,ey=drink?-1:-7+curl;
      p(deep,29,-39,35,-37,36,-28,35,-20,ex,-13,ex+3,ey-2,ex+5,ey-3,ex+5,ey,ex+1,ey+1,ex-3,ey-1,31,-13,30,-23,26,-30);
      p(skin,31,-38,34,-36,34,-22,ex+1,ey-3,ex+3,ey-2,ex,ey-1,ex-2,ey-4,31,-21);
      r(light,32,-21,3,1);r(light,33,-17,2,1);
    }
    p('#e5d5b6',27,-30,31,-28,36,-25,40,-25,44,-28,42,-24,38,-22,34,-22,27,-25);
    r('#faf0d2',37,-24,4,1);
    p(deep,9,-46,17,-49,23,-46,24,-39,20,-32,15,-26,9,-27,3,-34,2,-42);
    p('#9c929f',10,-46,17,-47,21,-45,21,-40,18,-34,14,-29,10,-30,6,-34,4,-41);
    p(light,6,-42,10,-45,16,-46,18,-45,12,-43,10,-39,9,-34,7,-35);
    line(c,'#847885',19,-42,17,-36);r(hi,25,-43,5,1);r('#343138',29,-39,2,2);r('#d6c4b6',29,-39,1,1);
    c.restore();
  }
}
class Lion extends Animal{
  constructor(id,x,lane,size){super('Lion',id,x,lane,size,.0064);this.extent=[-43,37,35];}
  choose(world){
    if(this.state==='Walking'&&!['heavy','storm','tornado'].includes(world.weather.mode))
      this.setState(Math.random()<.58-.24*world.season.wet?'Resting':'Patrolling',rand(2.6,5.2));
    else this.setState('Walking',rand(8,16));
  }
  paint(c,f,t){
    const p=(col,...a)=>poly(c,col,a),r=(...a)=>rect(c,...a);
    const rest=this.state==='Resting',gold='#ce9550',shadow='#98663e',mane='#835037',dark='#674235';
    if(rest)c.translate(0,6);
    const leg=(x,ph,far)=>{
      const s=Math.round(Math.sin(ph)*4),y=-Math.max(0,Math.round(Math.cos(ph)*2))-(rest?6:0);
      p(far?'#845b3d':shadow,x-3,-14,x+4,-15,x+3,-8,x+s,y-3,x+s+3,y-2,x+s+3,y,x+s-3,y,x+s-4,y-3,x-2,-8);
      if(!far){p(gold,x,-13,x+3,-13,x+1,-7,x+s,y-2,x+s+2,y-1,x+s-2,y-1,x+s-1,-5);r('#e2b773',x+s,-2+y,3,2);}
    };
    leg(-13,f+Math.PI,true);leg(11,f,true);
    let sway=Math.round(Math.sin(t*2)*2);
    line(c,shadow,-17,-18,-24,-14,2);line(c,gold,-24,-14,-29,-15+sway,2);line(c,gold,-29,-15+sway,-34,-23+sway,2);
    p(dark,-36,-26+sway,-32,-27+sway,-30,-24+sway,-32,-20+sway,-36,-21+sway,-38,-24+sway);
    p(shadow,-22,-16,-21,-22,-17,-25,-8,-25,1,-23,12,-25,19,-20,18,-13,12,-9,2,-10,-4,-13,-12,-12,-19,-10);
    p(gold,-20,-16,-19,-22,-15,-24,-8,-23,2,-22,12,-24,16,-20,14,-15,6,-13,-2,-14,-9,-14,-15,-12,-19,-12);
    p('#e5b76e',-17,-23,-7,-23,0,-21,10,-23,13,-21,2,-19,-7,-20,-17,-21);
    p('#e0b57d',-6,-15,2,-14,11,-16,12,-13,5,-11,-1,-12);
    leg(-16,f,false);leg(13,f+Math.PI,false);
    c.translate(0,Math.round(Math.cos(f*2)*.6));
    if(this.id%2===0){
    p(dark,10,-25,10,-29,15,-29,15,-32,22,-33,26,-30,29,-26,29,-17,24,-12,22,-9,17,-11,15,-8,13,-13,9,-12,10,-16,6,-17,8,-21,6,-23);
    p(mane,12,-25,13,-29,18,-29,19,-31,24,-30,27,-26,26,-17,23,-13,19,-14,17,-12,14,-16,12,-15,12,-19,9,-19,11,-23);
    p('#ab6c3d',12,-26,16,-30,23,-30,25,-27,18,-27,15,-23,12,-23);
    p('#995b36',15,-24,20,-27,23,-25,20,-22,19,-18,17,-20,15,-18);
    r('#bc824a',17,-29,4,1);r('#704533',13,-19,2,4);
    }else{
      p(shadow,11,-20,17,-26,20,-29,25,-29,27,-25,24,-18,19,-15,14,-12,11,-14);
      p(gold,11,-22,18,-26,21,-28,24,-27,24,-21,21,-17,15,-14,12,-15);
      r('#e6ba7b',16,-24,5,2);
    }
    p('#af7445',23,-27,26,-31,29,-30,29,-26,32,-23,32,-20,36,-19,35,-15,31,-13,25,-15,21,-19,21,-24);
    p('#dbab65',24,-27,27,-28,29,-25,31,-23,31,-20,35,-19,33,-16,29,-16,26,-18,23,-18);
    r('#784b35',26,-30,2,2);r('#4b3831',29,-23,2,2);r('#f9db99',28,-24,3,1);
    p('#f3d5a1',30,-19,35,-19,34,-15,30,-15,28,-17);r('#40302e',34,-20,3,2);
  }
}
class Leopard extends Animal{
  constructor(id,x,lane,size){super('Leopard',id,x,lane,size,.0125);this.extent=[-46,34,26];}
  choose(world){
    if(this.state==='Climbing')return this.setState('Perched',2.1);
    if(this.state==='Perched')return this.setState('Descending',1.6);
    if(this.state==='Descending'){this.elevation=0;this.climbCooldown=12;return this.setState('Walking',7);}
    if(this.state==='Stalking')return this.setState('Walking',rand(5,11));
    this.setState(world.weather.mode==='sunny'?'Stalking':'Walking',rand(4,9));
  }
  climb(dt,world){
    if(this.state==='Climbing')this.elevation=this.climbHeight*clamp(this.stateTime/1.6,0,1);
    else if(this.state==='Descending')this.elevation=this.climbHeight*(1-clamp(this.stateTime/1.6,0,1));
    else if(this.state!=='Perched'&&this.climbCooldown===0&&world.weather.mode!=='tornado'){
      for(const [x,base,height] of [[.131,.659,.294],[.886,.677,.38]]){
        if(Math.abs(this.x-x)<.008){
          this.climbHeight=(this.depth-base)*world.h+Math.min(world.h*height,world.w*(x<.5?.115:.145))*.57;
          this.setState('Climbing',1.6);break;
        }
      }
    }
  }
  paint(c,f,t){
    const p=(col,...a)=>poly(c,col,a),r=(...a)=>rect(c,...a);
    const ink='#4c4038',gold='#dea34d',light='#edbf72',shade='#9b703e';
    const crouch=this.state==='Stalking'||this.state==='Perched';
    if(crouch)c.translate(0,2);
    function leg(x,ph,far){
      let dx=Math.round(Math.sin(ph)*5),y=-Math.max(0,Math.round(Math.cos(ph)*2))-(crouch?2:0);
      p(far?'#83613e':shade,x-3,-13,x+3,-13,x+1,-7,x+dx,y-3,x+dx+3,y-2,x+dx+3,y,x+dx-2,y,x+dx-3,y-3,x-2,-7);
      if(!far){r(light,x+dx-1,y-2,4,2);r(ink,x,-9,2,2);r(ink,x+dx-1,y-5,2,1);}
    }
    leg(-14,f+Math.PI,true);leg(13,f,true);
    let tail=Math.sin(t*2)*2;
    const tailPts=[[-17,-16],[-25,-14],[-31,-13+tail],[-37,-16+tail],[-40,-22+tail],[-42,-23+tail]];
    for(let i=1;i<tailPts.length;i++){line(c,i%2?gold:light,...tailPts[i-1],...tailPts[i],2);r(ink,tailPts[i][0],tailPts[i][1],2,2);}
    p(shade,-22,-14,-20,-19,-15,-22,-8,-21,-2,-19,7,-19,14,-22,23,-22,27,-18,25,-13,20,-10,10,-10,2,-11,-5,-12,-12,-11,-17,-8,-21,-10);
    p(gold,-20,-15,-18,-19,-14,-21,-8,-20,-1,-18,7,-18,14,-21,22,-21,25,-17,21,-13,11,-12,1,-13,-8,-14,-14,-12,-18,-10);
    p(light,-7,-14,2,-14,12,-14,20,-16,19,-13,10,-11,1,-12);
    leg(-16,f,false);leg(14,f+Math.PI,false);
    const spots=[[-17,-18],[-12,-20],[-8,-17],[-4,-18],[1,-16],[6,-17],[10,-18],[15,-20],[19,-20],[-19,-14],[-13,-15],[-7,-14],[4,-13],[12,-15],[17,-16]];
    spots.forEach(([x,y],i)=>{r(ink,x,y,2,1);r(ink,x-1,y+1,1,2);if(i%2===0)r('#785137',x+2,y+1,1,2);});
    p(shade,18,-20,19,-25,22,-25,24,-22,26,-25,29,-24,29,-20,32,-19,34,-17,32,-14,27,-13,23,-14,19,-16);
    p(gold,21,-22,25,-21,28,-22,29,-19,32,-18,32,-15,27,-14,23,-16,20,-17);
    r(ink,20,-24,2,2);r(ink,27,-24,2,2);r(ink,28,-20,2,1);r(light,26,-21,3,1);
    r('#f4d6a1',28,-17,5,2);r(ink,32,-18,2,2);r(ink,23,-19,2,2);r(ink,25,-16,1,1);
  }
}
class ParticleSystem {
  constructor(capacity=850){
    this.items=Array.from({length:capacity},()=>({x:0,y:0,vx:0,vy:0,life:0,age:0,size:1,phase:0,type:'dust',floor:0}));
    this.count=0;this.credit=0;
  }
  clear(){this.count=0;this.credit=0;}
  spawn(type,x,y,vx,vy,life,size=1,floor=Infinity){
    if(this.count>=this.items.length)return;
    const p=this.items[this.count++];
    p.type=type;p.x=x;p.y=y;p.vx=vx;p.vy=vy;p.life=life;p.age=0;
    p.size=size;p.phase=rand(0,TAU);p.floor=floor;
  }
  release(i){
    // The active prefix is dense. Swap and pop recycles the same fixed set of records.
    const last=--this.count,tmp=this.items[i];this.items[i]=this.items[last];this.items[last]=tmp;
  }
  update(dt,world){
    const {w,h,season,weather}=world,m=weather.mode;
    this.credit+=dt*TYPES[m].rate*(m==='snow'?1-season.wet*.55:1)*clamp(w/650,.6,1.3);
    const scale=clamp(w/650,.62,1.4);
    for(;this.credit>=1;this.credit--){
      if(m==='sunny')this.spawn('dust',rand(0,w),rand(.64,.99)*h,rand(1,6),rand(-2,-.7),rand(1.5,4),1);
      else if(m==='snow')this.spawn('snow',rand(-w*.08,w*1.08),-3,rand(-5,4)*scale,rand(15,35)*scale,25,Math.random()>.73?2:1,h*rand(.67,1));
      else if(m==='tornado'){
        const a=rand(0,TAU),foot=weather.funnel*w;
        this.spawn('debris',foot+Math.sin(a)*w*.06,h*rand(.72,.8),rand(-12,12),-rand(15,44)*scale,rand(.7,2.4),rand(1,2.7)); 
      }else{
        const hard=m!=='rain';
        this.spawn('drop',rand(0,w*1.23),rand(-h*.1,0),-(hard?62:23)*scale,(hard?216:145)*scale,9,hard?rand(4,9):rand(3,6),h*rand(.66,1));
      }
    }
    for(let i=this.count-1;i>=0;i--){
      const p=this.items[i];p.age+=dt;
      if(p.age>=p.life||p.x< -w*.25||p.x>w*1.4){this.release(i);continue;}
      p.x+=p.vx*dt;p.y+=p.vy*dt;
      if(p.type==='snow')p.x+=Math.sin(p.age*2+p.phase)*13*dt;
      if(p.type==='debris')p.x+=(22*Math.sin(p.age*7+p.phase)+(weather.funnel*w-p.x)*1.9)*dt;
      if(p.y>=p.floor){
        if(p.type==='drop'&&Math.random()<.32){p.type='ripple';p.vx=p.vy=0;p.y=p.floor;p.floor=Infinity;p.age=0;p.life=.42;}
        else this.release(i);
      }
    }
  }
  draw(c){
    for(let i=0;i<this.count;i++){
      const p=this.items[i],x=p.x,y=p.y;
      switch(p.type){
        case 'dust':c.globalAlpha=.63*Math.sin(Math.PI*p.age/p.life);rect(c,'#ffe3a0',x,y,1,1);break;
        case 'snow':c.globalAlpha=.85;rect(c,'#e4edef',x,y,p.size,p.size);break;
        case 'drop':c.globalAlpha=.44;line(c,'#d5e2ed',x,y,x+p.vx/p.vy*p.size,y+p.size);break;
        case 'ripple':c.globalAlpha=.5*(1-p.age/p.life);rect(c,'#d2dbca',x-p.age*7,y,2+p.age*14,1);break;
        case 'debris':c.globalAlpha=.76*(1-p.age/p.life);rect(c,i%2?'#c3a36f':'#554d47',x,y,p.size+1,p.size);break;
      }
    }c.globalAlpha=1;
  }
}
class WeatherManager{
  constructor(){
    this.mode='sunny';this.shade=0;this.pool=new ParticleSystem();this.funnel=.43;this.funnelY=.76;
    this.strikeIn=1;this.bolt=null;this.boltLife=0;this.puddles=0;
  }
  select(mode){
    if(this.mode===mode)return;
    this.mode=mode;this.pool.clear();this.bolt=null;this.strikeIn=.7;this.onchange?.();
  }
  strike(world){
    // Reserve every animal's entire horizontal extent, with a further safety margin.
    // All bolt vertices belong to one surviving gap, so every segment is safe too.
    const blocks=world.animals.map(a=>[clamp(a.bounds.l-5,0,world.w),clamp(a.bounds.r+5,0,world.w)]).sort((a,b)=>a[0]-b[0]);
    const gaps=[];let start=0;
    for(const [l,r] of blocks){if(l-start>12)gaps.push([start+3,l-3]);start=Math.max(start,r);}
    if(world.w-start>12)gaps.push([start+3,world.w-3]);
    if(!gaps.length)return;
    const [l,r]=gaps[Math.floor(Math.random()*gaps.length)],base=rand(l,r),width=Math.min((r-l)*.34,world.w*.04);
    this.bolt=Array.from({length:12},(_,i)=>[clamp(base+rand(-width,width),l,r),world.h*.69*i/11]);
    this.boltLife=.19;
  }
  update(dt,world){
    const m=this.mode;
    this.shade=lerp(this.shade,TYPES[m].shade,1-Math.exp(-dt*1.6));
    this.puddles=lerp(this.puddles,['rain','heavy','storm'].includes(m)?(m==='rain'?.48:1):0,1-Math.exp(-dt*.43));
    if(m==='tornado'){
      // Pursuit uses nearest visible animal in screen space. Limit the funnel's displacement each step.
      const visible=world.animals.filter(a=>a.x>=0&&a.x<=1);
      let target=null,dist=Infinity;
      for(const a of visible){let d=((a.x-this.funnel)*world.w)**2+((this.funnelY-a.depth)*world.h)**2;if(d<dist){target=a;dist=d;}}
      if(target){
        this.funnel+=clamp(target.x-this.funnel,-.0037*dt,.0037*dt);
        this.funnelY+=clamp(target.depth-this.funnelY,-.012*dt,.012*dt);
      }
    }
    if(m==='storm'){
      this.strikeIn-=dt;this.boltLife-=dt;
      if(this.strikeIn<=0){this.strike(world);this.strikeIn=rand(2.8,5.2);}
      if(this.boltLife<=0)this.bolt=null;
    }
    this.pool.update(dt,world);
  }
  ground(c,w,h,t){
    if(this.puddles<.025)return;
    for(let i=0;i<10;i++){
      let x=w*((i*.317+.1)%1),y=h*(.72+(i*.127%1)*.24),ww=(7+i%4*6)*this.puddles*w/650;
      c.globalAlpha=this.puddles*.75;
      poly(c,'#7d9191',[x-ww,y,x-ww*.6,y-2,x+ww*.7,y-2,x+ww,y,x+ww*.6,y+2,x-ww*.6,y+2]);
      rect(c,'#b4bdb1',x-ww*.55+Math.sin(t+i),y-1,ww*.65,1);
    }c.globalAlpha=1;
  }
  draw(c,world){
    const {w,h,time:t}=world;
    if(this.mode==='tornado'){
      let bottom=this.funnelY*h,top=h*.255,foot=this.funnel*w;
      for(let i=0;i<=39;i++){
        const u=i/39,rx=(.003+.066*(1-u)**1.45)*w;
        const cx=foot+Math.sin(u*4+t*.8)*w*.016*(1-u)+w*.025*(1-u),cy=lerp(top,bottom,u);
        c.globalAlpha=.72-u*.12;
        rect(c,['#767082','#8f8390','#615e72','#aaa0a0'][i%4],cx-rx,cy,rx*2,Math.max(2,(bottom-top)/36));
        rect(c,'#c2b5b0',cx+Math.sin(i*.53+t*5)*rx*.7-rx*.16,cy,rx*.34+1,1);
      }c.globalAlpha=1;
    }
    this.pool.draw(c);
    if(this.bolt){
      // Revalidate the entire x-slab on every displayed frame, even while animals move or resize.
      let l=Infinity,r=-Infinity;
      for(const [x] of this.bolt){l=Math.min(l,x);r=Math.max(r,x);}
      if(world.animals.some(a=>a.bounds.r>=l-3&&a.bounds.l<=r+3)){this.bolt=null;return;}
      for(let i=1;i<this.bolt.length;i++)line(c,'#fff1c2',...this.bolt[i-1],...this.bolt[i],2);
      c.globalAlpha=.07;rect(c,'#fff1cd',0,0,w,h);c.globalAlpha=1;
    }
  }
}
class Ecosystem{
  constructor(){
    this.canvas=$('#world');this.c=this.canvas.getContext('2d',{alpha:false});
    this.terrain=new Landscape();this.season=new SeasonManager();this.weather=new WeatherManager();
    this.animals=[
      new Elephant(0,.197,.756,.91),new Elephant(1,.325,.729,.69),
      new Lion(2,.515,.84,.86),new Lion(3,.637,.815,.78),
      new Leopard(4,.098,.891,.67),new Leopard(5,.789,.835,.64)
    ];
    this.animals.forEach(a=>a.enter(0));this.order=[...this.animals];
    this.time=0;this.paused=false;this.last=0;this.frames=0;this.frameTime=0;this.fps=60;this.debug=false;
    this.inspected=null;this.inspectionTime=0;this.info=$('#inspection');
    this.resize();
    this.weather.onchange=()=>this.sync();
    this.season.onchange=()=>{if(this.season.name==='wet'&&this.weather.mode==='snow')this.weather.select('rain');this.sync();};
    this.bind();this.sync();this.render(0);
    this.loop=this.tick.bind(this);requestAnimationFrame(this.loop);
  }
  resize(){
    const b=this.canvas.getBoundingClientRect();
    const ratio=b.width/Math.max(1,b.height);
    const w=Math.max(160,Math.min(clamp(Math.round(b.width/1.75),325,980),Math.round(900*ratio)));
    const h=Math.max(90,Math.round(w/Math.max(.01,ratio)));
    this.w=this.canvas.width=w;this.h=this.canvas.height=h;this.c.imageSmoothingEnabled=false;
    this.terrain.resize(w,h);this.weather.bolt=null;this.weather.pool.clear();this.animals.forEach(a=>{a.worldHeight=h;a.geometry(w,h);});
    this.render(0);
  }
  bind(){
    document.querySelectorAll('[data-weather]').forEach(b=>b.addEventListener('click',()=>this.selectWeather(b.dataset.weather)));
    document.querySelectorAll('[data-season]').forEach(b=>b.addEventListener('click',()=>this.season.select(b.dataset.season)));
    $('#pause').addEventListener('click',()=>this.pause());
    $('#fullscreen').addEventListener('click',()=>this.fullscreen());
    $('#debug').addEventListener('click',()=>this.toggleDebug());
    document.addEventListener('fullscreenchange',()=>{
      const full=!!document.fullscreenElement;
      icon($('#fullscreen canvas'),full?'collapse':'expand');$('#fullscreen').ariaLabel=full?'Exit fullscreen':'Enter fullscreen';$('#fullscreen').title=$('#fullscreen').ariaLabel+' (F)';
    });
    this.canvas.addEventListener('pointermove',e=>{const b=this.canvas.getBoundingClientRect();this.terrain.pointer=clamp(((e.clientX-b.left)/b.width-.5)*2,-1,1);});
    this.canvas.addEventListener('pointerleave',()=>this.terrain.pointer=0);
    this.canvas.addEventListener('click',e=>{
      const b=this.canvas.getBoundingClientRect(),x=(e.clientX-b.left)/b.width*this.w,y=(e.clientY-b.top)/b.height*this.h;
      this.inspected=[...this.order].reverse().find(a=>x>=a.bounds.l&&x<=a.bounds.r&&y>=a.bounds.t&&y<=a.bounds.b)||null;
      this.inspectionTime=7;this.inspect();
    });
    window.addEventListener('keydown',e=>{
      if(e.altKey||e.ctrlKey||e.metaKey||e.repeat)return;
      const key=e.key.toLowerCase();
      if(key===' '&&e.target.closest('button'))return;
      if(/^[1-6]$/.test(key))this.selectWeather(Object.keys(TYPES)[Number(key)-1]);
      else if(key==='s')this.season.toggle();else if(key===' ')this.pause();
      else if(key==='d')this.toggleDebug();else if(key==='f')this.fullscreen();else return;
      e.preventDefault();
    });
    new ResizeObserver(()=>this.resize()).observe(this.canvas);
    document.addEventListener('visibilitychange',()=>{this.last=0;});
  }
  selectWeather(mode){if(mode==='snow'&&this.season.name==='wet')return;this.weather.select(mode);}
  async fullscreen(){
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else if(document.fullscreenEnabled)await document.documentElement.requestFullscreen();
      else throw Error('Fullscreen unavailable');
    }catch{
      $('#fullscreen').title='Fullscreen unavailable in this view';
      $('#fullscreen').ariaLabel=$('#fullscreen').title;
      $('#fullscreen').disabled=true;
    }
  }
  toggleDebug(){this.debug=!this.debug;$('#debug').setAttribute('aria-pressed',String(this.debug));this.performanceText();}
  performanceText(){$('#fps').textContent=this.fps+' FPS'+(this.debug?' · '+this.weather.pool.count+' particles':'');}
  pause(){
    this.paused=!this.paused;document.body.classList.toggle('paused',this.paused);
    $('#run-text').textContent=this.paused?'Simulation paused':'Simulation running';$('#live-text').textContent=this.paused?'PAUSED':'LIVE';
    const name=this.paused?'Resume simulation':'Pause simulation';$('#pause').ariaLabel=name;$('#pause').title=name+' (Space)';
    icon($('#pause canvas'),this.paused?'play':'pause');
  }
  sync(){
    const m=this.weather.mode,s=this.season.name;
    document.querySelectorAll('[data-weather]').forEach((b,i)=>{
      const id=b.dataset.weather;b.setAttribute('aria-pressed',String(m===id));b.disabled=id==='snow'&&s==='wet';
      b.title=b.disabled?'Snow is available in the dry season':TYPES[id].name+' ('+(i+1)+')';
      b.setAttribute('aria-label',b.title);
    });
    document.querySelectorAll('[data-season]').forEach(b=>{b.setAttribute('aria-pressed',String(s===b.dataset.season));b.setAttribute('aria-label',b.title);});
    icon($('#condition-icon'),m);$('#condition-name').textContent=TYPES[m].name;
    $('#condition-season').textContent=s==='dry'?'Dry Season':'Wet Season';this.clockText();
    if(this.paused){this.weather.shade=TYPES[m].shade;this.season.wet=Number(s==='wet');this.render(0);}
  }
  clockText(){
    const left=Math.ceil(this.season.remaining);
    $('#countdown').textContent=left===60?'01:00':'00:'+String(left).padStart(2,'0');
    $('#progress').style.transform='scaleX('+this.season.remaining/60+')';
  }
  inspect(){
    const a=this.inspected;
    if(!a||this.inspectionTime<=0||a.x<0||a.x>1){this.info.hidden=true;this.inspected=null;return;}
    this.info.hidden=false;this.info.textContent=a.species+' · '+a.state;
    this.info.style.left=clamp(a.x*100,18,82)+'%';this.info.style.top=clamp((a.bounds.t-3)/this.h*100,14,97)+'%';
  }
  render(dt){
    const {c,season,terrain,weather,w,h,time}=this;
    terrain.ensure(season.wet,weather.shade);terrain.draw(c,time,dt,weather.shade);
    weather.ground(c,w,h,time);
    this.order.sort((a,b)=>a.depth-b.depth);
    for(const a of this.order)a.draw(c,time);
    terrain.foreground(c,time,season.wet,TYPES[weather.mode].wind);
    if(weather.shade>.05){c.globalAlpha=weather.shade*.12;rect(c,'#233451',0,0,w,h);c.globalAlpha=1;}
    weather.draw(c,this);if(this.inspected)this.inspect();
  }
  tick(now){
    const realDt=this.last?Math.max(0,(now-this.last)/1000):0;this.last=now;
    if(!document.hidden){
      const dt=Math.min(realDt,.06);
      if(!this.paused){
        this.time+=dt;this.season.update(dt);
        for(const a of this.animals){a.update(dt,this);a.geometry(this.w,this.h);}
        this.weather.update(dt,this);this.inspectionTime-=dt;this.render(dt);
      }
      this.frames++;this.frameTime+=Math.min(realDt,.5);
      if(this.frameTime>=.5){
        this.fps=Math.min(240,Math.round(this.frames/this.frameTime));this.frames=this.frameTime=0;
        this.performanceText();this.clockText();
      }
    }
    requestAnimationFrame(this.loop);
  }
}
new Ecosystem();
})();
