(() => {
  "use strict";

  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const TAU = Math.PI * 2;
  const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
  const lerp = (a, b, t) => a + (b - a) * t;
  const approach = (a, b, rate, dt) => lerp(a, b, 1 - Math.exp(-rate * dt));
  const mod = (n, length) => ((n % length) + length) % length;

  class Random {
    constructor(seed) { this.seed = seed >>> 0; }
    next() {
      this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
      return this.seed / 4294967296;
    }
    between(a, b) { return lerp(a, b, this.next()); }
    int(a, b) { return Math.floor(this.between(a, b + 1)); }
    pick(items) { return items[Math.floor(this.next() * items.length)]; }
  }

  function surface(width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(width));
    canvas.height = Math.max(1, Math.ceil(height));
    return canvas;
  }
  function polygon(ctx, color, points) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
    ctx.closePath();
    ctx.fill();
  }
  function stroke(ctx, color, width, points) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
    ctx.stroke();
  }
  function ellipse(ctx, color, x, y, rx, ry) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y, Math.max(.01,rx), Math.max(.01,ry), 0, 0, TAU);
    ctx.fill();
  }
  // Integer scanlines keep small silhouettes and their highlights on the same pixel grid.
  function pixelOval(ctx, color, x, y, rx, ry) {
    ctx.fillStyle = color;
    for (let dy = Math.ceil(-ry); dy <= ry; dy++) {
      const span = rx * Math.sqrt(Math.max(0, 1 - (dy / ry) ** 2));
      ctx.fillRect(Math.round(x - span), Math.round(y + dy), Math.max(1, Math.round(span * 2)), 1);
    }
  }
  function colorMix(a, b, amount) {
    const ar = parseInt(a.slice(1), 16), br = parseInt(b.slice(1), 16);
    const channel = shift => Math.round(lerp((ar >> shift) & 255, (br >> shift) & 255, amount));
    return "#" + ((1 << 24) + (channel(16) << 16) + (channel(8) << 8) + channel(0)).toString(16).slice(1);
  }

  // Small instrument glyphs use the same Canvas API as the habitat.
  function paintIcon(canvas, kind) {
    const box = canvas.getBoundingClientRect();
    const size = Math.max(24, Math.ceil((box.width || 20) * Math.min(window.devicePixelRatio || 1, 3)));
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d");
    ctx.scale(size / 24, size / 24);
    ctx.lineJoin = ctx.lineCap = "round";
    const ink = getComputedStyle(canvas).color;
    const line = (points, color = ink, width = 1.65) => stroke(ctx, color, width, points);
    const path = (data, color = ink, width = 1.65, fill = false) => {
      const p = new Path2D(data);
      if (fill) { ctx.fillStyle = color; ctx.fill(p); }
      else { ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(p); }
    };
    const cloud = (color, shade) => {
      const d = "M5.5 15.1 C.7 15.1 1.2 8.8 5.7 8.4 C6.8 2.9 15.1 2.8 16.8 8.1 C22.4 7.5 23.4 15.1 18.1 15.1 Z";
      path(d, shade, 0, true); path(d, color, 1.45);
    };
    switch (kind) {
      case "brand":
        ctx.fillStyle = "#edb171"; ctx.fillRect(0,0,24,24);
        ellipse(ctx,"#29281f",16.4,6.2,2.3,2.3);
        path("M2 15.8 C4.5 15.3 5.2 9.6 8.1 9.8 C11 10 11 15.4 14.3 15.4 C16.9 15.4 17.3 11.8 19.4 11.9 C20.6 12 21.3 13.4 22 14.3","#29281f",1.7);
        path("M2 18.8 C5.8 18.8 6.6 14.5 8.4 14.6 C10.1 14.7 11.1 18.9 14.5 18.8 C18.1 18.7 18.5 15.6 20 15.7 C20.6 15.7 21.5 16.5 22 17.2","#29281f",1.55);
        break;
      case "muted": case "sound":
        path("M3 9 H7 L12 5 V19 L7 15 H3 Z");
        if (kind === "muted") { line([16,9,21,15]); line([21,9,16,15]); }
        else { path("M15 8 Q19 12 15 16 M18 5 Q25 12 18 19"); }
        break;
      case "book": path("M12 6 Q7 3 2.5 5 V18 Q7.5 16.6 12 20 Q16.5 16.6 21.5 18 V5 Q17 3 12 6 V20"); break;
      case "speed": path("M3 16 A9 9 0 0 1 21 16 M12 14 L16 9 M5 17 H19"); ellipse(ctx,ink,12,14,1.4,1.4); break;
      case "pause": ctx.fillStyle = ink; ctx.fillRect(6,5,4,14); ctx.fillRect(14,5,4,14); break;
      case "play": polygon(ctx,ink,[6,4,20,12,6,20]); break;
      case "expand": path("M4 9 V4 H9 M15 4 H20 V9 M20 15 V20 H15 M9 20 H4 V15"); break;
      case "collapse": path("M4 9 H9 V4 M15 4 V9 H20 M20 15 H15 V20 M9 20 V15 H4"); break;
      case "pin": path("M19 10 C19 15 12 21 12 21 C12 21 5 15 5 10 A7 7 0 1 1 19 10 Z"); ellipse(ctx,ink,12,10,2,2); break;
      case "time": path("M9 2 H15 M12 2 V5 M18 5 L20 4 M12 8 V13 L15 14"); path("M20 13 A8 8 0 1 1 4 13 A8 8 0 1 1 20 13 Z"); break;
      case "weather": path("M3 15.5 Q3 12 6.5 11.9 Q7.2 7.3 11.8 8 Q15.3 8.2 16.2 11.8 Q20.5 11.6 20.5 15.7 Q20.3 19 17 19 H6 Q3 19 3 15.5 Z M13.5 4.2 Q19.4 3 19.8 9.2 M16 1 V2 M20.8 3.4 L21.8 2.5 M22 7.3 L23.3 7.1"); break;
      case "season": path("M4 17 C2 7 13 6 20 3 C21 12 17 20 9 19 M3 22 Q8 13 16 9"); break;
      case "sunny":
        ellipse(ctx,"#f5b66b",12,12,4.4,4.4);
        for (let i=0;i<8;i++) { const a=i*TAU/8; line([12+Math.cos(a)*7,12+Math.sin(a)*7,12+Math.cos(a)*9.6,12+Math.sin(a)*9.6],"#efb774",1.65); }
        break;
      case "rain": case "heavy":
        cloud(kind === "rain" ? "#a5c2c9" : "#8facbf",kind === "rain" ? "#53666a" : "#465560");
        for (let i=0;i<(kind === "heavy" ? 4 : 3);i++) {
          const x = 6+i*(kind === "heavy" ? 4 : 5);
          line([x,17,x-1.6,kind === "heavy" ? 21 : 20],"#8eb9ce",1.55);
        }
        break;
      case "snow":
        for (let i=0;i<6;i++) {
          const a=i*Math.PI/3+Math.PI/2, c=Math.cos(a), s=Math.sin(a);
          line([12,12,12+c*9,12+s*9],"#b9cfd9",1.45);
          line([12+c*4.8-s*2.8,12+s*4.8+c*2.8,12+c*6.2,12+s*6.2,12+c*4.8+s*2.8,12+s*4.8-c*2.8],"#b9cfd9",1.35);
        }
        break;
      case "storm": cloud("#b8adc9","#645b71"); polygon(ctx,"#e0c298",[12.2,12.3,17,12.3,13.5,16.2,16.1,16.2,9,23,11.4,17.8,8.7,17.8]); break;
      case "tornado": path("M2 5 Q8 2.7 18.2 4.6 Q23.5 5.7 19.5 7.5 Q14 9.5 4.7 7.9 M5.4 11 Q11.3 12.6 18.5 10.6 M7.2 14.2 Q12.3 15.4 16.5 13.8 M10.1 17.1 Q12.8 17.5 14.5 16.6 M12.1 19 L10.3 21.5","#bbbcab",1.65); break;
      case "dry": path("M4 20 H20 M12 18 V6 M12 12 Q6 11 6 6 Q11 7 12 12 M12 15 Q18 14 18 9 Q13 10 12 15 M12 8 Q9.7 5 12 2 Q14.2 5 12 8"); break;
      case "wet": path("M12 2 C10 6 5.5 11.2 5.5 15 A6.5 6.5 0 0 0 18.5 15 C18.5 11.2 14 6 12 2 Z M9.2 15 Q9.3 17.6 11.5 18"); break;
      case "cycle": path("M20.5 9 A8.5 8.5 0 0 0 5.1 6 L2.8 9 M3 4.5 V9 H7.5 M3.5 15 A8.5 8.5 0 0 0 18.9 18 L21.2 15 M21 19.5 V15 H16.5"); break;
      case "close": line([6,6,18,18]); line([18,6,6,18]); break;
    }
  }

  const DRY = {
    sky: "#9e8197", middle: "#f1a485", horizon: "#ffd48b", sun: "#fff0ad",
    ridge1: "#d79a92", ridge2: "#bd8490", ridge3: "#a67b83", ridgeLit: "#d39794",
    far: "#d3a06f", farLight: "#eec38a", plain: "#e2aa61", meadow: "#d89952",
    earth: "#bb7946", near: "#935c3c", glint: "#f4cb7c", straw: "#dba354",
    shadow: "#87583e", dark: "#4a3932", brush: "#766142", water: "#b4a59a",
    bark: "#4b3938", barkLit: "#876044", leaf: "#3d3636", leafMid: "#534a3c", leafLit: "#82704c"
  };
  const WET = {
    sky: "#799eac", middle: "#b9c3b3", horizon: "#efd79c", sun: "#fff2c9",
    ridge1: "#a8adae", ridge2: "#929eaa", ridge3: "#7e9195", ridgeLit: "#bbc0af",
    far: "#a1ab7e", farLight: "#ccd099", plain: "#acb776", meadow: "#91a25e",
    earth: "#758953", near: "#566e48", glint: "#d5cc84", straw: "#a3af67",
    shadow: "#566949", dark: "#344239", brush: "#546a4e", water: "#8eada6",
    bark: "#45423b", barkLit: "#737252", leaf: "#354b40", leafMid: "#45604a", leafLit: "#678159"
  };

  function branch(ctx, color, start, joint, end, root, tip) {
    const dx = end[0]-start[0], dy = end[1]-start[1], n = Math.hypot(dx,dy) || 1;
    const px = -dy/n, py = dx/n;
    polygon(ctx,color,[start[0]+px*root,start[1]+py*root,joint[0]+px*root*.6,joint[1]+py*root*.6,
      end[0]+px*tip,end[1]+py*tip,end[0]-px*tip,end[1]-py*tip,joint[0]-px*root*.6,joint[1]-py*root*.6,
      start[0]-px*root,start[1]-py*root]);
  }

  function acacia(ctx, x, base, height, breadth, colors, seed, detail) {
    const random = new Random(seed);
    ctx.save(); ctx.translate(Math.round(x),Math.round(base)); ctx.scale(breadth,height);
    // A crooked bole splits into wide horizontal boughs underneath separate umbrella crowns.
    polygon(ctx,colors.bark,[-.15,.008,-.071,-.028,-.043,-.21,-.058,-.36,-.034,-.48,-.068,-.57,-.022,-.54,
      .02,-.64,.045,-.62,.018,-.49,.011,-.36,.032,-.21,.024,-.05,.095,-.006,.17,.009,.045,.004,-.012,.019]);
    polygon(ctx,colors.barkLit,[.003,-.03,.006,-.23,-.016,-.365,.002,-.48,.026,-.57,.013,-.455,
      .017,-.36,.032,-.2,.023,-.055,.083,-.015,.025,-.024]);
    const limbs = [
      [[-.016,-.32],[-.19,-.50],[-.55,-.655],.028,.005],
      [[-.15,-.48],[-.32,-.63],[-.33,-.76],.017,.003],
      [[-.025,-.46],[-.13,-.69],[-.28,-.85],.024,.004],
      [[-.085,-.62],[-.04,-.78],[.07,-.91],.012,.003],
      [[.003,-.38],[.22,-.53],[.38,-.78],.024,.004],
      [[.161,-.51],[.43,-.565],[.62,-.68],.018,.003],
      [[.012,-.52],[.09,-.72],[.32,-.86],.014,.003]
    ];
    for (const [a,b,c,r,t] of limbs) {
      branch(ctx,colors.bark,a,b,c,r,t);
      if (detail) branch(ctx,colors.barkLit,[a[0]+.004,a[1]],[b[0]+.004,b[1]-.004],c,r*.25,t*.4);
      for (let i=0;i<3;i++) {
        const k=.35+i*.2, xx=lerp(b[0],c[0],k), yy=lerp(b[1],c[1],k);
        branch(ctx,colors.bark,[xx,yy],[xx+.022,yy-.048],[xx+random.between(-.07,.12),yy-.10],.006,.0015);
      }
    }
    ctx.restore();
    const crowns = [[-.49,-.695,.36,.09],[-.30,-.816,.29,.099],[-.12,-.91,.35,.098],
      [.10,-.95,.36,.092],[.323,-.858,.30,.087],[.50,-.713,.325,.093],[.69,-.674,.20,.075]];
    for (const [cx,cy,rx,ry] of crowns) {
      const xx=x+cx*breadth, yy=base+cy*height, rw=rx*breadth, rh=ry*height;
      // Paint each crown as one broken mass. Separate lit patches follow its
      // upper surface, leaving the lower twigs and pendant foliage in shadow.
      const left=Math.floor(xx-rw),right=Math.ceil(xx+rw),phase=random.next()*TAU;
      const top=[],bottom=[];
      for(let px=left;px<=right;px++) {
        const u=clamp((px-xx)/rw,-1,1), cap=Math.sqrt(Math.max(0,1-u*u));
        const waves=Math.sin(u*9+phase)*.14+Math.sin(u*21-phase)*.09;
        const y1=Math.round(yy-rh*(cap*(.81+waves)+random.next()*.085));
        const y2=Math.round(yy+rh*(cap*(.38+.16*Math.sin(u*13+phase))+.14*random.next()));
        top.push(y1); bottom.push(y2);
        ctx.fillStyle=colors.leaf; ctx.fillRect(px,y1,1,Math.max(1,y2-y1));
        const lightDepth=(y2-y1)*clamp(.47+.21*Math.sin(u*5+.4)+.19*Math.sin(u*13+phase)+.1*Math.sin(u*28),.08,.91);
        ctx.fillStyle=colors.leafMid; ctx.fillRect(px,y1,1,Math.max(1,Math.round(lightDepth)));
      }
      if(!detail) continue;
      const highlights=[colors.leafMid,colorMix(colors.leafMid,colors.leafLit,.47),colors.leafLit];
      for(let i=0;i<rw*1.15;i++) {
        const xx1=random.int(left,right), j=xx1-left, depth=random.next(), thickness=bottom[j]-top[j];
        const py=Math.round(top[j]+thickness*depth);
        const run=random.int(1,Math.max(2,Math.round(rw*.12)));
        if(depth<.57) {
          ctx.fillStyle=highlights[depth<.18?2:random.int(0,1)];
          ctx.fillRect(xx1,py,run,1);
          if(i%4===0) ctx.fillRect(xx1+1,py-1,Math.max(1,run-2),1);
        } else {
          ctx.fillStyle=colors.leaf; ctx.fillRect(xx1,py,Math.max(1,run*.6),2);
          if(i%5===0) ctx.fillRect(xx1,bottom[j]-1,2,random.int(2,Math.max(3,Math.round(rh*.31))));
        }
      }
    }
  }

  function grassTuft(ctx, x, y, size, color, lean, blades, random) {
    ctx.fillStyle=color;
    ctx.beginPath();
    for (let i=0;i<blades;i++) {
      const fan=(i/(blades-1 || 1)-.5)*1.75, bx=x+fan*size*.40;
      const h=size*random.between(.40,1)*(1-Math.abs(fan)*.24);
      ctx.moveTo(Math.round(bx-size*.13),Math.round(y));
      ctx.lineTo(Math.round(bx+fan*h*.83+lean*h),Math.round(y-h));
      ctx.lineTo(Math.round(bx+size*.13),Math.round(y));
    }
    ctx.fill();
  }

  function seedGrass(c,x,y,size,colors,random) {
    const blades=random.int(8,15);
    for(let i=0;i<blades;i++) {
      const offset=random.between(-.75,.75), root=x+offset*size*.82;
      const reach=size*(offset*.85+random.between(.05,.38)), height=size*random.between(.38,1.15);
      polygon(c,colors[i%3],[root-size*.07,y,root+reach*.38,y-height*.63,root+reach,y-height,
        root+reach*.47,y-height*.50,root+size*.07,y]);
      if(i%4===1) {
        const tip=root+reach, top=y-height;
        stroke(c,colors[0],Math.max(.65,size*.052),[root,y,root+reach*.33,y-height*.64,tip,top]);
        polygon(c,colors[2],[tip,top+1,tip+size*.07,top-size*.19,tip+size*.18,top-size*.25,tip+size*.12,top-size*.07]);
      }
    }
  }

  function kopje(c,x,y,size,p) {
    const rock=colorMix(p.ridge3,p.far,.57), sun=colorMix(p.farLight,p.ridgeLit,.43), dark=colorMix(rock,p.brush,.51);
    c.save(); c.translate(Math.round(x),Math.round(y)); c.scale(size,size);
    polygon(c,dark,[-1,0,-.89,-.10,-.74,-.16,-.34,-.16,-.17,-.25,.18,-.21,.41,-.16,.66,-.16,.84,-.1,1,0]);
    polygon(c,rock,[-.64,-.12,-.57,-.26,-.46,-.31,-.16,-.32,-.06,-.24,-.14,-.11,-.39,-.08]);
    polygon(c,sun,[-.64,-.14,-.56,-.27,-.43,-.31,-.19,-.31,-.11,-.26,-.43,-.22,-.49,-.13]);
    polygon(c,rock,[-.18,-.21,-.15,-.37,-.04,-.43,.23,-.42,.34,-.32,.30,-.18,.08,-.13]);
    polygon(c,sun,[-.16,-.32,-.11,-.39,-.02,-.43,.23,-.41,.25,-.36,.08,-.32,-.04,-.25]);
    polygon(c,rock,[.25,-.12,.32,-.24,.52,-.27,.63,-.21,.65,-.11,.53,-.06]);
    polygon(c,sun,[.31,-.21,.39,-.25,.50,-.26,.59,-.21,.45,-.17]);
    c.restore();
  }

  const ridgeProfiles = [
    [[-.08,.48],[.02,.41],[.09,.38],[.16,.43],[.23,.365],[.30,.317],[.35,.34],[.41,.285],[.47,.36],[.55,.396],[.61,.43],[.70,.397],[.77,.34],[.81,.35],[.86,.30],[.92,.335],[1.05,.38]],
    [[-.07,.50],[.03,.441],[.10,.454],[.16,.394],[.21,.374],[.26,.415],[.32,.43],[.38,.389],[.43,.399],[.49,.449],[.55,.437],[.64,.475],[.70,.435],[.78,.429],[.84,.381],[.90,.402],[.95,.37],[1.06,.407]],
    [[-.07,.48],[.04,.465],[.12,.49],[.19,.457],[.24,.468],[.32,.435],[.38,.463],[.46,.477],[.54,.453],[.64,.492],[.71,.461],[.79,.474],[.87,.438],[.94,.461],[1.06,.441]]
  ];

  class Landscape {
    constructor() {
      this.pointer = 0;
      this.pan = 0;
      this.grasses = [];
      this.clouds = [];
    }
    resize(w,h) {
      this.w=w; this.h=h; this.pad=12;
      this.dry=this.build(DRY,false); this.wet=this.build(WET,true);
      this.frost=this.buildFrost();
      const random=new Random(1809);
      this.grasses.length=0;
      for (let i=0;i<100;i++) {
        const y=random.between(.67,.985);
        this.grasses.push({x:random.next()*w,y:y*h,size:(y-.53)*random.between(7,19)*w/860,phase:random.next()*TAU});
      }
      this.makeClouds();
      this.skyStamp="";
    }
    build(p, wet) {
      const w=this.w, h=this.h, pad=this.pad;
      const ridge=surface(w+pad*2,h), land=surface(w+pad*2,h), front=surface(w+pad*2,h);
      const r=ridge.getContext("2d"); r.translate(pad,0);
      for (let layer=0;layer<3;layer++) {
        const random=new Random(714+layer*179);
        const nodes=ridgeProfiles[layer], edge=[];
        for (let j=1;j<nodes.length;j++) {
          const a=nodes[j-1], b=nodes[j], steps=Math.max(3,Math.round((b[0]-a[0])*w/3));
          const detail=random.between(.002,.010);
          for (let k=0;k<steps;k++) {
            const t=k/steps, x=lerp(a[0],b[0],t)*w;
            const rough=(Math.sin(k*.72)+Math.sin(k*.21)*2)*detail*Math.sin(t*Math.PI)+random.next()*.0018;
            edge.push(Math.round(x),Math.round((lerp(a[1],b[1],t)+rough)*h));
          }
        }
        polygon(r,[p.ridge1,p.ridge2,p.ridge3][layer],[...edge,w+pad,h*.62,-pad,h*.62]);
        const ridgeColor=[p.ridge1,p.ridge2,p.ridge3][layer];
        const light=colorMix(ridgeColor,p.ridgeLit,.27);
        // Lit shoulders start at actual summits and taper along erosion gullies.
        for(let j=1;j<nodes.length-1;j++) {
          const [px,py]=nodes[j], next=nodes[j+1];
          if(py>=nodes[j-1][1]||py>=next[1]) continue;
          const startX=px*w, endX=lerp(px,next[0],random.between(.39,.72))*w;
          const face=[];
          for(let q=0;q<edge.length-1;q+=2) {
            if(edge[q]>=startX && edge[q]<=endX) face.push(edge[q],edge[q+1]);
          }
          if(face.length<4) continue;
          const fall=h*random.between(.036,.072),spread=endX-startX;
          const x=face[0],y=face[1];
          face.push(endX+spread*.21,y+fall*.88,x+spread*.61,y+fall*.67,
            x+spread*.69,y+fall*.91,x+spread*.33,y+fall*.60,
            x+spread*.37,y+fall*.72,x+spread*.13,y+fall*.39);
          polygon(r,light,face);
          stroke(r,colorMix(ridgeColor,light,.55),1,[x+spread*.17,y+fall*.43,x+spread*.22,y+fall*.65,x+spread*.41,y+fall*.91]);
        }
      }
      const haze=r.createLinearGradient(0,h*.455,0,h*.557);
      haze.addColorStop(0,p.horizon+"00"); haze.addColorStop(1,p.horizon+"50");
      r.fillStyle=haze; r.fillRect(-pad,h*.455,w+pad*2,h*.105);
      const c=land.getContext("2d"); c.translate(pad,0);
      const random=new Random(902715);
      const band=(color, y, wave, phase, rough) => {
        const pts=[-pad,h+2,-pad,y*h];
        for(let x=-pad;x<=w+pad+4;x+=4) {
          const yy=y*h+(Math.sin(x/w*10+phase)+.6*Math.sin(x/w*22-phase))*wave*h;
          pts.push(x,Math.round(yy+random.between(-rough,rough)));
        }
        pts.push(w+pad+4,h+2); polygon(c,color,pts);
      };
      band(p.far,.525,.009,0,.7);
      band(p.farLight,.554,.007,1,.6);
      // Hazy tree lines and horizontal glints compress the scale of the far plain.
      for(let i=0;i<120;i++) {
        const x=random.between(-pad,w+pad), y=h*random.between(.53,.596), s=w*random.between(.0016,.005);
        c.fillStyle=colorMix(p.far,p.ridge3,.24);
        c.fillRect(x,y,s*4,Math.max(1,s*.5)); c.fillRect(x+s,y-s*.38,s*2,s*.65);
      }
      const farTrees=[[.043,.554,.036],[.22,.56,.042],[.265,.548,.027],[.335,.562,.071],[.35,.562,.037],
        [.441,.54,.027],[.49,.568,.049],[.595,.547,.026],[.695,.563,.049],[.725,.555,.026],[.793,.554,.052],[.868,.558,.039],[.97,.55,.033]];
      const distant={bark:colorMix(p.far,p.ridge3,.50),barkLit:p.far,leaf:colorMix(p.far,p.ridge3,.62),leafMid:colorMix(p.far,p.ridge3,.50)};
      for(const [x,y,s] of farTrees) acacia(c,w*x,h*y,h*s,h*s,distant,Math.floor(x*7321),false);
      band(p.plain,.60,.012,2,.8);
      band(p.meadow,.687,.013,-2,.8);
      band(colorMix(p.meadow,p.earth,.55),.783,.021,.2,1);
      band(p.earth,.872,.017,1,.7);
      band(colorMix(p.earth,p.near,.60),.951,.016,.5,1);
      // Meandering ochre shelves catch light between broad areas of taller grass.
      const patches=[
        [.01,.587,.20,.004], [.43,.574,.25,.0025],[.72,.609,.27,.004],[.22,.626,.38,.005],
        [.68,.639,.43,.006],[.04,.672,.28,.008],[.48,.674,.24,.005],[.83,.702,.26,.008],
        [.26,.735,.48,.010],[.62,.757,.44,.008],[.10,.808,.26,.009],[.56,.835,.31,.008],
        [.89,.873,.39,.010],[.32,.914,.38,.008]
      ];
      for(const [u,v,sw,sh] of patches) {
        const y=v*h, x=u*w, length=sw*w, high=sh*h;
        polygon(c,colorMix(v<.69?p.plain:p.earth,p.glint,v<.70?.60:.38),
          [x-length*.52,y,x-length*.3,y-high*.6,x-length*.08,y-high,x+length*.20,y-high*.6,
            x+length*.5,y-high*.05,x+length*.22,y+high*.3,x-length*.12,y+high*.5]);
      }
      for(let i=0;i<Math.round(w*1.45);i++) {
        const u=random.between(-.02,1.02), d=Math.pow(random.next(),1.42), v=.559+d*.441, x=u*w,y=v*h;
        const L=Math.max(1,w*.0014+random.next()*w*(.008+d*.010));
        c.fillStyle = i%4===0?p.shadow:i%3===0?p.farLight:p.glint;
        c.globalAlpha=random.between(.10,.39);
        c.fillRect(Math.round(x),Math.round(y),Math.ceil(L),1+(d>.61&&i%13===0?1:0));
      }
      c.globalAlpha=1;
      const treeColor={bark:colorMix(p.bark,p.far,.48),barkLit:p.shadow,leaf:colorMix(p.leaf,p.far,.53),leafMid:colorMix(p.leafMid,p.far,.47)};
      for (const [x,y,s] of [[-.012,.622,.10],[.254,.64,.105],[.413,.607,.079],[.568,.604,.061],[.681,.612,.073],[.807,.636,.15],[.841,.638,.071]]) {
        acacia(c,x*w,y*h,s*h,s*h*1.08,treeColor,Math.round(x*8291),false);
      }
      // Broken tussocks, seed heads and stones are baked once for each seasonal palette.
      const grassColors=[p.straw,p.glint,p.shadow,p.brush,colorMix(p.earth,p.shadow,.46)];
      for(let i=0;i<Math.round(w*.95);i++) {
        const v=random.between(.604,1.02), x=random.between(-pad,w+pad), y=v*h;
        const size=(.4+(v-.58)*random.between(4,23))*Math.min(w/820,1.3);
        const col=grassColors[random.int(0,4)];
        c.globalAlpha=v<.69?.48:random.between(.48,.88);
        grassTuft(c,x,y,size,col,.15,random.int(3,6),random);
        if(i%10===0) {
          c.fillStyle=p.glint; c.fillRect(Math.round(x+size*.21),Math.round(y-size),Math.max(1,Math.round(size*.33)),1);
        }
      }
      c.globalAlpha=1;
      // A few banks of taller, seed-bearing grass break up the open trails.
      const stands=[[.021,.790,11],[.195,.695,7],[.281,.818,10],[.338,.893,15],[.435,.775,10],
        [.475,.945,17],[.553,.813,8],[.667,.754,7],[.739,.929,13],[.851,.816,10],
        [.929,.850,13],[.968,.956,17],[.097,.944,15],[.597,.962,11]];
      const stalks=[colorMix(p.shadow,p.brush,.36),p.straw,colorMix(p.glint,p.straw,.37)];
      for(const [u,v,size] of stands) {
        const density=random.int(3,6);
        for(let j=0;j<density;j++) {
          const px=u*w+random.between(-1.2,1.2)*size, py=v*h+random.between(-1.4,1.4);
          seedGrass(c,px,py,size*w/970*random.between(.62,1.17),stalks,random);
        }
      }
      kopje(c,w*.319,h*.655,w*.039,p);
      kopje(c,w*.742,h*.607,w*.024,p);
      const rocks=[[.207,.78,11],[.224,.781,6],[.607,.889,12],[.626,.890,5],[.837,.739,6],[.067,.899,9],[.356,.676,4]];
      for(const [u,v,k] of rocks) {
        const x=u*w,y=v*h,s=k*w/950;
        polygon(c,p.shadow,[x-s*1.2,y,x-s*.64,y-s*.55,x-s*.11,y-s*.73,x+s*.54,y-s*.53,x+s,y,x+s*.3,y+s*.12]);
        polygon(c,colorMix(p.farLight,p.ridge3,.52),[x-s,y-s*.12,x-s*.61,y-s*.59,x-s*.13,y-s*.77,x+s*.30,y-s*.55,x,y-s*.12]);
      }
      this.treePositions = [
        {x:.085, base:.755, height:Math.min(h*.599,w*.263),seed:8392},
        {x:.946, base:.704, height:Math.min(h*.418,w*.194),seed:838}
      ];
      for(const tree of this.treePositions) {
        const x=tree.x*w,y=tree.base*h,s=tree.height;
        polygon(c,colorMix(p.shadow,p.earth,.32),[x-s*.84,y+s*.034,x-s*.54,y-.5,x-s*.18,y-2,
          x+s*.16,y-1,x+s*.27,y+2,x-s*.04,y+3,x-s*.24,y+s*.039]);
        acacia(c,x,y,s,s*1.03,p,tree.seed,true);
        grassTuft(c,x-s*.035,y+2,s*.075,p.brush,.18,10,random);
      }
      const fg=front.getContext("2d"); fg.translate(pad,0);
      const nearColor=colorMix(p.dark,p.shadow,.40);
      for(let i=0;i<w*.19;i++){
        const x=random.between(-pad,w+pad), edge=Math.abs(x/w-.5)*2;
        const y=h*random.between(.975,1.055)+4, size=h*random.between(.015,.058)*(1+edge*.65);
        grassTuft(fg,x,y,size,random.pick([p.dark,nearColor,p.shadow]),.17,random.int(4,7),random);
      }
      this.drawAloe(fg,w*.037,h*1.013,Math.min(h*.133,w*.054),p,random);
      this.drawAloe(fg,w*.954,h*1.03,Math.min(h*.15,w*.073),p,random);
      if(wet) {
        for(let i=0;i<65;i++) {
          const x=random.next()*w,y=random.between(.78,1)*h;
          c.fillStyle=i%2?"#ccb57a":"#c7ca97"; c.fillRect(Math.round(x),Math.round(y),2,1);
        }
      }
      return {ridge,land,front};
    }
    buildFrost() {
      // A fixed snow mask follows the lit grass and upper canopy in the dry
      // painting. Only its opacity changes while snow accumulates or melts.
      const source=this.dry.land,w=source.width,h=source.height;
      const pixels=source.getContext("2d").getImageData(0,0,w,h).data;
      const image=surface(w,h), c=image.getContext("2d"), frost=c.createImageData(w,h);
      const mid=parseInt(DRY.leafMid.slice(1),16), tip=parseInt(DRY.leafLit.slice(1),16);
      const random=new Random(92454);
      for(let y=0;y<h;y++) {
        const distance=clamp((y/h-.52)*2.1,0,1);
        for(let x=0;x<w;x++) {
          const i=(y*w+x)*4;
          if(pixels[i+3]<160) continue;
          const red=pixels[i], green=pixels[i+1], blue=pixels[i+2], rgb=(red<<16)|(green<<8)|blue;
          let coverage;
          if(rgb===tip || rgb===mid) {
            coverage=rgb===tip?.91:Math.max(0,Math.sin(x*.091+y*.27)-.44)*.81;
          } else if(y>h*.522 && red>111 && green>79) {
            const drift=.46+.21*Math.sin(x*.018+y*.153)+.22*Math.sin(x*.033-y*.249)
              +.12*Math.sin(x*.051+y*.393)+random.between(-.08,.08);
            const lit=clamp((green-70)/75,.08,1);
            coverage=clamp((drift-.21+lit*.12)*2.1,0,1)*lit;
          } else { continue; }
          const shade=clamp((red+green+blue-360)/275,0,1);
          frost.data[i]=Math.round(196+shade*40-distance*6);
          frost.data[i+1]=Math.round(200+shade*35-distance*5);
          frost.data[i+2]=Math.round(203+shade*27-distance*6);
          frost.data[i+3]=Math.round(coverage*242);
        }
      }
      c.putImageData(frost,0,0);
      return image;
    }
    drawAloe(c,x,y,size,p,random) {
      for(let i=0;i<15;i++) {
        const t=i/14-.5, spread=t*size*2.3, ht=size*random.between(.65,1.1)*(1-Math.abs(t)*1.12);
        const bx=x+t*size*.34;
        polygon(c,i%2?p.dark:colorMix(p.dark,p.brush,.28),[bx-size*.075,y,bx+spread*.29,y-ht*.49,bx+spread,y-ht,bx+spread*.49,y-ht*.39,bx+size*.09,y]);
      }
    }
    makeClouds() {
      this.clouds.length=0;
      // Low, wind-stretched banks have a shaded underside and small detached wisps.
      for(const [index,config] of [[.21,.165,.20,.049],[.49,.124,.15,.034],[.78,.195,.26,.055],[.982,.09,.16,.047],[.31,.292,.14,.026],[.61,.306,.12,.024]].entries()) {
        const [x,y,wide,tall]=config, random=new Random(index*987+728);
        const cw=Math.max(16,Math.round(this.w*wide)), ch=Math.max(5,Math.round(this.h*tall));
        const cloud=surface(cw,ch+5), c=cloud.getContext("2d");
        const lobes=[];
        for(let j=0;j<13;j++) {
          const t=j/12,cx=cw*(.065+t*.87),bulk=Math.sin(t*Math.PI);
          lobes.push([cx,ch*(.70+.06*Math.sin(t*9)),cw*random.between(.055,.115),
            Math.max(1,ch*(.10+.43*bulk)*random.between(.48,1.2))]);
        }
        for(let px=0;px<cw;px++) {
          let upper=ch+1,lower=-1;
          for(const [lx,ly,rx,ry] of lobes) {
            const u=(px-lx)/rx;
            if(Math.abs(u)>=1) continue;
            const depth=Math.sqrt(1-u*u);
            upper=Math.min(upper,ly-depth*ry); lower=Math.max(lower,ly+depth*ry*.42);
          }
          if(lower<upper) continue;
          const y=Math.round(upper),height=Math.max(1,Math.round(lower)-y);
          c.fillStyle="#dda39a"; c.fillRect(px,y,1,height);
          const middle=Math.max(1,Math.round(height*(.40+.18*Math.sin(px*.12))));
          c.fillStyle="#edb6a1"; c.fillRect(px,y,1,middle);
          c.fillStyle="#f4c5a7"; c.fillRect(px,Math.round(lower)-1,1,1);
          if(random.next()<.16 && height>3) {
            c.fillStyle="#f0bdab"; c.fillRect(px,y-1,random.int(2,5),1);
          }
        }
        c.fillStyle="#efb79f"; c.fillRect(cw*.10,ch*.89,cw*.55,1);
        c.fillStyle="#e7ad9e"; c.fillRect(cw*.43,ch+1,cw*.48,1);
        this.clouds.push({image:cloud,x:x*this.w,y:y*this.h,speed:.6+index*.13});
      }
    }
    drawSky(c,time,wet,weather) {
      const w=this.w,h=this.h,s=weather.style;
      const stamp=[Math.round(wet*30),Math.round(s.cover*38),weather.kind].join("-");
      if(stamp!==this.skyStamp) {
        this.skyStamp=stamp;
        const top=colorMix(colorMix(DRY.sky,WET.sky,wet),s.sky,s.cover);
        const mid=colorMix(colorMix(DRY.middle,WET.middle,wet),s.sky,s.cover*.78);
        const low=colorMix(colorMix(DRY.horizon,WET.horizon,wet),s.light,s.cover*.92);
        this.skyGradient=c.createLinearGradient(0,0,0,h*.63);
        this.skyGradient.addColorStop(0,top); this.skyGradient.addColorStop(.51,mid); this.skyGradient.addColorStop(.89,low); this.skyGradient.addColorStop(1,low);
      }
      c.fillStyle=this.skyGradient; c.fillRect(0,0,w,h);
      const sx=w*.635-this.pan*.6, sy=h*.268, radius=Math.min(h*.109,w*.061);
      c.globalAlpha=(1-s.cover*.91);
      const glow=c.createRadialGradient(sx,sy,radius*.52,sx,sy,radius*2.35);
      glow.addColorStop(0,"#ffe1a982"); glow.addColorStop(.6,"#ffd39434"); glow.addColorStop(1,"#ffd39100");
      c.fillStyle=glow; c.fillRect(sx-radius*2.4,sy-radius*2.4,radius*4.8,radius*4.8);
      c.fillStyle=colorMix(DRY.sun,WET.sun,wet);
      for(let dy=-Math.floor(radius);dy<=radius;dy++) {
        const t=dy/radius;
        if((t>.53&&t<.59)||(t>.77&&t<.84)) continue;
        const span=Math.sqrt(Math.max(0,radius*radius-dy*dy));
        c.fillRect(Math.round(sx-span),Math.round(sy+dy),Math.round(2*span),1);
      }
      c.globalAlpha=.70*(1-s.cover*.63);
      for(const cloud of this.clouds) {
        const x=mod(cloud.x+time*cloud.speed*w/960+cloud.image.width*.45,w+cloud.image.width)-cloud.image.width;
        c.drawImage(cloud.image,Math.round(x-this.pan*.6),Math.round(cloud.y));
      }
      c.globalAlpha=1;
      if(s.cover>.01) weather.drawCloudCeiling(c,w,h,time);
    }
    layer(c,kind,wet,offset) {
      const x=-this.pad+Math.round(offset);
      if(wet<.997) c.drawImage(this.dry[kind],x,0);
      if(wet>.003) {
        c.globalAlpha=wet>.997?1:wet;
        c.drawImage(this.wet[kind],x,0); c.globalAlpha=1;
      }
    }
    drawBase(c,time,season,weather) {
      const wet=season.wetness;
      this.drawSky(c,time,wet,weather);
      this.layer(c,"ridge",wet,-this.pan*.42);
      this.drawBirds(c,time,weather.style.cover);
      this.layer(c,"land",wet,this.pan*.35);
      if(weather.snowCover>.008) {
        c.globalAlpha=weather.snowCover; c.drawImage(this.frost,-this.pad+Math.round(this.pan*.35),0); c.globalAlpha=1;
      }
      this.drawWater(c,time,wet,weather);
      const w=this.w;
      c.fillStyle=wet>.5?"#74844d":"#bc884d";
      c.beginPath();
      for(const g of this.grasses) {
        const sway=Math.sin(time*(1.7+weather.style.wind*.17)+g.phase+g.x*.027);
        const dx=(sway*(.28+weather.style.wind*.080)+.21)*g.size;
        c.moveTo(g.x,g.y); c.lineTo(g.x+dx,g.y-g.size); c.lineTo(g.x+g.size*.24,g.y);
      }
      c.fill();
      if(weather.snowCover>.01) {
        c.globalAlpha=weather.snowCover*.76;
        c.fillStyle="#e5e3d1";
        for(let i=0;i<180;i++) {
          const x=mod(i*137.2,w),y=(.60+mod(i*19.13,43)*.0093)*this.h;
          c.fillRect(x,y,(2+mod(i*2.34,10))*w/890,1+mod(i,2));
        }
        c.globalAlpha=1;
      }
    }
    drawWater(c,time,wet,weather) {
      const w=this.w,h=this.h,amt=clamp(.23+wet*.57+weather.water*.54,0,1);
      for(const [u,v,spread] of [[.616,.749,.143],[.804,.662,.058],[.205,.861,.050]]) {
        const cx=w*u,cy=h*v,rx=w*spread*(.41+amt*.68),ry=h*(.007+amt*.016);
        pixelOval(c,colorMix("#b99267","#87947c",amt),cx-1,cy,rx*1.055,ry*1.48);
        c.fillStyle=colorMix("#b6b3a1","#819f9f",amt);
        for(let j=-Math.ceil(ry);j<=ry;j++) {
          const t=j/ry,half=rx*Math.sqrt(Math.max(0,1-t*t))*(.88+.12*Math.sin(j*1.9));
          c.fillRect(Math.round(cx-half+j*1.6),Math.round(cy+j),Math.round(half*2),1);
        }
        c.fillStyle=colorMix("#ffe0a5","#d5dac3",amt);
        for(let k=0;k<9;k++) {
          const y=Math.sin(k*8.23)*ry*.72, x=Math.sin(k*5.11+time*.30)*rx*.67;
          c.fillRect(Math.round(cx+x-rx*.10),Math.round(cy+y),Math.max(1,rx*(.13+.09*Math.sin(k+time))),1);
        }
      }
    }
    drawBirds(c,time,cover) {
      c.globalAlpha=.78-cover*.45;
      for(const [i,bird] of [[.515,.175,3],[.533,.15,2.7],[.543,.19,2.2],[.735,.315,2.1],[.749,.297,1.8]].entries()) {
        const x=mod(bird[0]*this.w+time*(1.6+i*.04)*this.w/920,this.w+10)-5;
        const y=bird[1]*this.h+Math.sin(time*.65+i)*1.1, wing=bird[2]*this.w/880;
        const flap=Math.sin(time*3.8+i*1.9)*.7;
        stroke(c,"#5d505c",1.15,[x-wing*1.6,y-wing*.54+flap,x-wing*.62,y-wing*.39,x,y+.8,x+wing*.6,y-wing*.53,x+wing*1.5,y-wing*.85+flap]);
      }
      c.globalAlpha=1;
    }
    drawFront(c,wet) { this.layer(c,"front",wet,this.pan*.95); }
  }

  const strideLeg = (phase, span, lift) => [Math.sin(phase)*span, Math.max(0,-Math.cos(phase))*lift];

  function elephantLeg(c, x, y, phase, back, rear, calf) {
    const [reach,lift]=strideLeg(phase,5,3);
    const foot=x+reach, knee=x-reach*.34+(rear?-1:1), bottom=-lift;
    const base=back?"#685f72":calf?"#938a92":"#a3989d";
    polygon(c,back?"#574f61":"#695f70",[x-7,y,x+7,y,x+6,y+14,knee+4,-16,
      foot+4,bottom-4,foot+6,bottom-2,foot+6,bottom,foot-5,bottom,foot-6,bottom-2,knee-5,-16,x-6,y+13]);
    polygon(c,base,[x-5,y,x+5,y,x+4,y+15,knee+2,-16,foot+3,bottom-4,foot+4,bottom-2,
      foot-4,bottom-2,knee-3,-16,x-4,y+13]);
    if(!back) {
      stroke(c,"#7c717e",1,[knee-3,-15,knee-.5,-14,knee+3,-15]);
      c.fillStyle="#d0b8ab"; c.fillRect(Math.round(foot+.5),Math.round(bottom-3),2,2); c.fillRect(Math.round(foot-3),Math.round(bottom-3),2,2);
    }
  }

  function drawElephant(c, a) {
    const phase=a.phase, time=a.artTime, calf=a.young;
    const bob=Math.sin(phase*2)*.65, hip=-29, front=15;
    const dark=calf?"#675b68":"#62596d", mid=calf?"#998a90":"#9a8f9c", high=calf?"#bda69f":"#bbacaa";
    elephantLeg(c,hip+5,-35,phase+Math.PI,true,true,calf);
    elephantLeg(c,front+3,-36,phase,true,false,calf);
    c.save(); c.translate(0,bob);
    const swing=Math.sin(phase*.70)*3.0;
    stroke(c,dark,1.9,[-37,-48,-42,-41,-44,-29,-45+swing,-20]);
    polygon(c,"#574e5c",[-45+swing,-22,-43+swing,-20,-44+swing,-13,-48+swing,-15,-47+swing,-19]);
    polygon(c,dark,[-42,-42,-41,-51,-36,-58,-29,-62,-21,-64,-7,-65,3,-63,11,-62,
      17,-65,29,-61,32,-54,30,-36,25,-30,21,-26,11,-25,4,-22,-6,-22,-17,-24,-27,-23,-36,-29,-40,-34]);
    polygon(c,mid,[-40,-43,-39,-51,-34,-57,-27,-60,-18,-62,-6,-63,3,-61,13,-60,21,-62,
      27,-57,27,-38,21,-29,7,-27,-3,-24,-16,-26,-26,-25,-34,-31,-39,-36]);
    polygon(c,high,[-39,-49,-35,-56,-29,-59,-21,-61,-9,-62,0,-61,6,-59,0,-57,-14,-59,-27,-56,-34,-53]);
    polygon(c,calf?"#877782":"#827989",[-38,-40,-30,-37,-23,-34,-13,-34,-3,-31,11,-31,20,-35,18,-28,6,-26,
      -5,-24,-17,-27,-25,-25,-33,-30]);
    polygon(c,calf?"#a79597":"#a398a1",[-32,-52,-23,-57,-10,-57,-6,-53,-14,-51,-18,-45,-23,-43,-29,-45]);
    stroke(c,"#817581",1,[-30,-46,-32,-43,-32,-38]);
    stroke(c,"#b4a6a5",1,[-27,-42,-25,-43,-23,-44]);
    stroke(c,"#837888",1,[-19,-29,-12,-28,-7,-29]);
    c.restore();
    elephantLeg(c,hip,-36,phase,false,true,calf);
    elephantLeg(c,front,-39,phase+Math.PI,false,false,calf);
    c.save(); c.translate(0,bob);
    polygon(c,mid,[-38,-42,-28,-47,-20,-40,-23,-31,-24,-26,-29,-25,-34,-29]);
    polygon(c,"#a398a0",[-35,-43,-29,-45,-25,-42,-27,-36,-31,-34,-35,-36]);
    stroke(c,"#807581",1.1,[-25,-40,-25,-35,-28,-31,-28,-29]);
    const drinking=a.action==="Drinking", browsing=a.action==="Browsing" || a.action==="Calling";
    const headDip=drinking?3:Math.sin(phase+.4)*.6;
    c.translate(0,headDip);
    polygon(c,dark,[12,-57,20,-62,27,-66,34,-65,39,-61,41,-55,45,-51,45,-42,
      41,-36,33,-33,24,-35,17,-42]);
    polygon(c,mid,[18,-56,24,-62,28,-64,34,-63,37,-60,39,-54,43,-51,43,-43,
      39,-37,33,-35,25,-38,19,-44]);
    polygon(c,high,[26,-62,31,-64,35,-62,37,-58,39,-54,39,-50,36,-53,34,-59,30,-60]);
    // The trunk follows a short articulated centerline. Its tip curls up to browse.
    const curl=browsing?(.50+.50*Math.sin(time*1.55)):0, wag=Math.sin(time*1.5)*2;
    const tx=43+wag+curl*9, ty=drinking?-4:-12-curl*8;
    const trunk=[39,-48,45,-48,46,-40,44+wag,-30,tx+1,ty-4,tx+3,ty-1,tx+7,ty-3-curl*4,
      tx+8,ty-1-curl*4,tx+5,ty+3,tx+1,ty+3,tx-3,ty,tx-5,ty-5,39+wag,-30,38,-39];
    polygon(c,dark,trunk);
    polygon(c,mid,[40,-47,44,-47,44,-40,42+wag,-30,tx,ty-4,tx+3,ty,tx+6,ty-2,tx+4,ty+1,tx+1,ty+1,tx-2,ty-2,tx-4,ty-6,40+wag,-30]);
    for(let i=0;i<4;i++) stroke(c,"#776d7c",.85,[40+(i===3?wag:0),-39+i*4,43+(i===3?wag:0),-39.7+i*4]);
    if(!calf) {
      polygon(c,"#9d897c",[33,-42,37,-42,41,-40,48,-39,53,-41,58,-45,55,-40,51,-37,45,-36,39,-37,34,-39]);
      polygon(c,"#f3dec0",[33,-42,37,-42,42,-40,49,-40,54,-42,58,-45,55,-41,51,-38,45,-37,39,-38,34,-39]);
    } else { polygon(c,"#d9c4aa",[35,-41,40,-39,44,-39,40,-38,36,-39]); }
    const flap=Math.sin(time*2.05+a.offset)*2;
    c.save(); c.translate(flap*.4,0);
    polygon(c,"#695e70",[28,-60,23,-63,16,-64,10,-61,6,-56,7,-50,9,-47,8,-44,13,-42,
      14,-38,18,-38,21,-34,25,-36,28,-43,27,-49,30,-55]);
    polygon(c,calf?"#a68c90":"#a79399",[27,-59,22,-61,16,-62,11,-59,8,-55,9,-51,11,-48,10,-45,15,-43,
      16,-40,19,-40,22,-36,25,-39,26,-45,25,-51,28,-55]);
    polygon(c,calf?"#b19794":"#b7a3a3",[11,-57,16,-60,22,-60,26,-58,22,-55,18,-48,16,-45,13,-48]);
    stroke(c,"#887884",1.2,[26,-58,23,-55,21,-50,21,-46]);
    stroke(c,"#c1aba6",1,[10,-56,13,-59,19,-61,22,-60]);
    c.restore();
    stroke(c,"#726775",1,[32,-53,34,-54,37,-53]);
    c.fillStyle="#4b434e"; c.fillRect(34,-51,3,2); c.fillStyle="#f2d6b9"; c.fillRect(36,-51,1,1);
    c.fillStyle="#887b85"; c.fillRect(30,-46,3,1); c.fillRect(33,-45,3,1);
    c.restore();
  }

  function catLeg(c, x, top, phase, hind, back, leopard, female) {
    const span=leopard?6.6:5.1;
    const [reach,lift]=strideLeg(phase,span,leopard?4.1:3.2);
    const foot=x+reach+(hind?-2:1), knee=x+(hind?4.0:-1.1)-reach*.24, bottom=-lift;
    const shade=back?(leopard?"#8e633f":"#9f7143"):(leopard?"#d5a052":female?"#d5ab73":"#d5a252");
    const ankle=hind?foot-2.7:foot-1.2;
    polygon(c,back?"#75553b":"#87613d",[x-4,top,x+4,top,knee+2.5,top*.59,ankle+1.8,bottom-4,
      foot+4,bottom-3,foot+5,bottom-1,foot+4,bottom,foot-3,bottom,ankle-2,bottom-4,knee-3,top*.56,x-4,top+4]);
    polygon(c,shade,[x-3,top,x+3.6,top,knee+1.5,top*.59,ankle+1,bottom-4.3,foot+3.5,bottom-3,
      foot+3.8,bottom-1.5,foot-2,bottom-1.5,ankle-1,bottom-4,knee-2,top*.56]);
    if(leopard) {
      c.fillStyle=back?"#574333":"#654431";
      c.fillRect(Math.round(knee-2),Math.round(top*.61),2,2);
      c.fillRect(Math.round(ankle),Math.round(bottom-7),2,1);
    }
  }

  function catTail(c, phase, leopard, female) {
    const lift=Math.sin(phase*.51)*2, wave=Math.cos(phase*.48)*2;
    const path=leopard?[-20,-25,-28,-25,-34,-29,-39,-37+lift,-44,-40+lift,-50,-39+wave,-53,-35+wave]:
      [-22,-26,-29,-25,-33,-20+lift*.5,-39,-18+lift,-44,-21+lift,-46,-27+wave];
    c.lineJoin="round"; c.lineCap="round";
    stroke(c,leopard?"#684c36":"#855e3a",leopard?4.1:3.3,path);
    stroke(c,leopard?"#d6a15c":female?"#d8ac72":"#d8a054",leopard?2.5:1.8,path);
    if(leopard) {
      for(let i=2;i<path.length-2;i+=2) {
        stroke(c,"#654636",2.75,[path[i],path[i+1],lerp(path[i],path[i+2],.32),lerp(path[i+1],path[i+3],.32)]);
      }
      stroke(c,"#efcf92",2.2,path.slice(-4));
    } else {
      polygon(c,"#6d4936",[-46,-24+wave,-49,-27+wave,-50,-31+wave,-47,-33+wave,-44,-30+wave,-44,-27+wave]);
    }
  }

  const rosettes=[[-19,-27],[-15,-31],[-11,-27],[-8,-31],[-3,-29],[2,-30],[7,-29],[12,-31],
    [16,-28],[18,-24],[11,-25],[6,-24],[0,-25],[-6,-24],[-13,-24],[-18,-22],[-20,-17],
    [-16,-18],[-12,-20],[-7,-21],[-1,-21],[4,-20],[9,-21],[14,-20],[-19,-12],[16,-16]];

  function drawCat(c,a,leopard) {
    const phase=a.phase, female=a.female, mane=!leopard&&!female;
    const bob=Math.sin(phase*2)*.66;
    const stalk=a.action==="Stalking" || a.action==="Sheltering";
    const dip=stalk?2.3:0;
    c.save(); c.translate(0,dip);
    catLeg(c,-16,-20,phase+Math.PI,true,true,leopard,female);
    catLeg(c,13,-20,phase,false,true,leopard,female);
    c.save(); c.translate(0,bob);
    catTail(c,phase,leopard,female);
    const coat=leopard?"#d7a04f":female?"#d5ad79":"#d9a253", lit=leopard?"#e6b568":female?"#e6c492":"#edbe70";
    const shade=leopard?"#af7845":female?"#b58a5e":"#b98043", outline=leopard?"#765337":"#92683e";
    polygon(c,outline,[-25,-22,-24,-28,-20,-32,-15,-33,-7,-32,0,-31,8,-32,14,-34,21,-32,
      24,-28,23,-20,18,-16,10,-16,5,-17,-1,-16,-9,-17,-15,-15,-21,-15,-24,-18]);
    polygon(c,coat,[-24,-22,-22,-28,-18,-31,-12,-32,-4,-30,4,-30,13,-33,18,-32,22,-28,
      22,-21,18,-18,9,-18,5,-19,-2,-18,-9,-19,-16,-16,-20,-16,-23,-18]);
    polygon(c,lit,[-22,-28,-18,-31,-12,-32,-4,-30,5,-30,14,-33,18,-32,18,-30,
      12,-30,5,-28,-4,-28,-14,-30,-19,-28]);
    polygon(c,shade,[-23,-22,-18,-21,-14,-22,-7,-21,-1,-22,6,-21,15,-22,20,-26,21,-21,
      17,-17,9,-17,5,-18,-1,-17,-9,-18,-15,-16,-20,-16]);
    polygon(c,leopard?"#e7c98b":"#e2bb80",[-11,-19,-4,-20,2,-19,8,-19,13,-20,12,-17,
      6,-17,2,-17,-2,-16,-8,-17]);
    c.restore();
    catLeg(c,-18,-23,phase,true,false,leopard,female);
    catLeg(c,15,-24,phase+Math.PI,false,false,leopard,female);
    c.save(); c.translate(0,bob);
    polygon(c,coat,[-24,-24,-20,-29,-16,-28,-12,-24,-13,-20,-17,-14,-20,-15,-23,-19]);
    polygon(c,lit,[-22,-25,-20,-28,-17,-28,-16,-26,-20,-24]);
    if(leopard) {
      for(const [i,spot] of rosettes.entries()) {
        const [x,y]=spot;
        c.fillStyle="#5d4534"; c.fillRect(x,y,2,1.7);
        if(i%3!==0) { c.fillRect(x-.8,y+1.1,1.4,2); c.fillRect(x+2,y+1.5,1.1,1.8); }
        if(i%4===0) { c.fillStyle="#a47741"; c.fillRect(x+.7,y+1.3,1.2,1.3); }
      }
    }
    const headBob=a.action==="Scent checking"?2.8+Math.sin(a.artTime*3)*.8:0;
    c.translate(0,headBob);
    if(mane) {
      polygon(c,"#6c4638",[13,-38,17,-43,22,-45,30,-43,34,-39,34,-34,37,-30,
        34,-26,35,-22,31,-23,30,-18,27,-19,25,-14,21,-17,18,-14,17,-19,
        13,-18,14,-22,9,-22,10,-26,7,-27,11,-32,10,-35]);
      polygon(c,"#965838",[14,-37,19,-42,25,-43,30,-41,32,-38,29,-33,31,-29,29,-25,26,-25,
        25,-20,22,-22,20,-18,18,-22,15,-21,16,-26,12,-24,13,-29,10,-28,14,-32]);
      polygon(c,"#b17544",[15,-37,20,-41,25,-42,30,-40,28,-37,23,-37,20,-34,17,-33,18,-36]);
      polygon(c,"#804e37",[14,-31,16,-33,16,-29,14,-26,18,-28,18,-24,16,-22,14,-23]);
      stroke(c,"#b57545",1,[20,-31,18,-27,18,-25]); stroke(c,"#774732",1,[24,-28,23,-24,21,-22]);
    } else {
      polygon(c,shade,[14,-31,18,-35,24,-36,28,-32,29,-27,26,-23,20,-21,14,-22]);
    }
    const hx=mane?4:0, hy=mane?-3:0;
    c.translate(hx,hy);
    polygon(c,outline,[19,-34,18,-38,19,-40,22,-40,25,-37,27,-38,30,-39,32,-38,32,-34,
      34,-32,34,-30,39,-28,39,-25,36,-23,31,-23,28,-21,23,-22,21,-26,18,-29]);
    polygon(c,coat,[20,-34,19,-37,20,-39,22,-38,24,-35,28,-36,30,-38,31,-37,30,-34,
      32,-32,33,-29,37,-28,38,-26,35,-24,30,-24,28,-22,24,-23,22,-26,19,-29]);
    polygon(c,lit,[22,-34,25,-35,29,-35,32,-32,33,-30,30,-30,28,-32,25,-30,21,-30]);
    polygon(c,"#f0d5a4",[26,-28,30,-29,33,-28,36,-28,38,-27,36,-24,31,-24,28,-22,25,-24]);
    polygon(c,"#78513e",[20,-37,21,-38,23,-35,21,-35]);
    c.fillStyle=leopard?"#4e3e32":"#5f4434"; c.fillRect(29,-32,3,2); c.fillRect(36,-28.6,3,2);
    c.fillStyle="#eed395"; c.fillRect(31,-32,1,1);
    stroke(c,"#795640",1,[31,-25,33,-24.5,36,-25]);
    if(leopard) {
      c.fillStyle="#594332"; c.fillRect(22,-33,2,2); c.fillRect(24,-30,2,1); c.fillRect(26,-34,2,1);
      c.fillRect(23,-27,1.5,1.5); c.fillRect(26,-26,1.5,1.3); c.fillRect(33,-27,1,1);
    }
    c.restore(); c.restore();
  }

  const SPECIES = {
    lion: {name:"African lion",latin:"Panthera leo",members:["Lioness","Male lion"],
      about:"A lioness and a maned male patrol together. They keep a tighter formation in the dry season, pausing to scent the ground or scan the open grass. Thunder sends the pride toward cover."},
    elephant: {name:"African elephant",latin:"Loxodonta africana",members:["Calf","Adult"],
      about:"The calf follows the adult along a shared route. Watch their ears fan, trunks curl to browse, and heads dip at the waterholes. Dry conditions bring the pair closer and encourage drinking."},
    leopard: {name:"African leopard",latin:"Panthera pardus",members:["Leopard I","Leopard II"],
      about:"These solitary cats travel in separate lanes, alternating a low stalk with a quicker lope. At an acacia they can climb a bough, look out from its crown, and descend to the grass."}
  };
  const CONDITIONS = {
    sunny:   {name:"Sunny",        speed:[.98,.92,1.02],cover:0,wind:.65,sky:"#9c879d",light:"#ffd28c",tint:"#9f794a",wash:0,rate:9},
    rain:    {name:"Rain",         speed:[1.12,.98,1.18],cover:.64,wind:2.1,sky:"#738595",light:"#cbc4b2",tint:"#53778a",wash:.15,rate:165},
    heavy:   {name:"Heavy rain",   speed:[1.32,.80,1.48],cover:.89,wind:5.3,sky:"#4d6074",light:"#9eaaa9",tint:"#3c5365",wash:.30,rate:420},
    snow:    {name:"Snow",         speed:[.73,.70,.83],cover:.86,wind:1.3,sky:"#a0a8b9",light:"#e2dfd1",tint:"#b2bcce",wash:.28,rate:100},
    storm:   {name:"Thunderstorm", speed:[1.49,1.10,1.65],cover:.96,wind:7.0,sky:"#4f4a66",light:"#a79ba8",tint:"#34354f",wash:.38,rate:305},
    tornado: {name:"Tornado",      speed:[1.68,1.30,1.84],cover:.87,wind:8.5,sky:"#746f6b",light:"#bfb59a",tint:"#615d51",wash:.24,rate:112}
  };
  const WEATHER_KEYS=Object.keys(CONDITIONS);
  const DRAW_ORIGIN={x:62,y:83};
  const paintAnimal=(c,animal) => animal.kind==="elephant"?drawElephant(c,animal):drawCat(c,animal,animal.kind==="leopard");

  class Animal {
    constructor(kind,id,start,lane,scale,rate) {
      Object.assign(this,{kind,id,lane,scale,rate});
      this.random=new Random(98163+id*723);
      this.offset=this.random.next()*TAU;
      this.phase=this.offset; this.artTime=0; this.paintAge=1; this.sprite=surface(127,92);
      this.action="Walking"; this.stateTime=this.random.between(4,9);
      this.speed=rate; this.pace=1; this.angle=0; this.lift=0; this.leader=null;
      // Each animal enters at the left edge. Pre-roll its route so the first view
      // samples different moments of six already-running journeys.
      this.x=-.102;
      this.advance((start-this.x)/rate);
      this.rig={x:0,y:0,k:1,angle:0};
      this.box={left:0,right:0,top:0,bottom:0};
    }
    advance(dt) { this.x=mod(this.x+this.speed*dt,1); }
    update(dt,world) {
      this.stateTime-=dt;
      if(this.stateTime<=0) this.decide(world);
      const wet=world.season.wetness, weather=world.weather;
      const idx=this.kind==="lion"?0:this.kind==="elephant"?1:2;
      let factor=lerp(.91,1.22,wet)*CONDITIONS[weather.kind].speed[idx]*this.pace;
      if(this.leader) {
        const gap=mod(this.leader.x-this.x+.5,1)-.5;
        const wanted=lerp(.086,.142,wet)*(weather.kind==="storm"||weather.kind==="snow"?.70:1);
        factor*=clamp(1+(gap-wanted)*7.5,.56,1.52);
      }
      if(weather.kind==="tornado") factor*=1+.50*clamp(1-Math.abs(this.x-weather.vortex.x)/.25,0,1);
      this.speed=approach(this.speed,this.rate*factor,2.4,dt);
      this.advance(dt);
      this.animate(dt);
    }
    animate(dt) {
      this.artTime+=dt;
      this.phase+=dt*(this.kind==="elephant"?2.2:this.kind==="lion"?3.4:4.7)*clamp(this.speed/this.rate,.22,2.6);
      this.paintAge+=dt;
    }
    state(name,pace,min,max) {
      this.action=name; this.pace=pace; this.stateTime=this.random.between(min,max);
    }
    decide() { this.state("Walking",1,5,10); }
    react(world) {
      // Existing actions finish naturally. Alert animals shorten their next decision interval.
      this.stateTime=Math.min(this.stateTime,world.weather.kind==="storm"||world.weather.kind==="tornado"?.55:2.6);
    }
    place(world) {
      const w=world.w,h=world.h, k=world.animalUnit*this.scale;
      const ground=h*(this.lane+.006*Math.sin(this.x*12+this.offset*.33));
      const g=this.rig;
      g.x=this.x*w+world.land.pan*.35; g.y=ground-this.lift; g.k=k; g.angle=this.angle;
      // Conservative rotated bounds include animated tails, trunks, feet and ear tips.
      const minX=this.kind==="elephant"?-53:-55, maxX=this.kind==="elephant"?64:45;
      const minY=this.kind==="elephant"?-69:-49, maxY=5;
      const co=Math.cos(g.angle)*k,si=Math.sin(g.angle)*k;
      const cx=(minX+maxX)/2,cy=(minY+maxY)/2,rx=(maxX-minX)/2,ry=(maxY-minY)/2;
      const mx=g.x+cx*co-cy*si,my=g.y+cx*si+cy*co;
      const dx=Math.abs(rx*co)+Math.abs(ry*si),dy=Math.abs(rx*si)+Math.abs(ry*co);
      Object.assign(this.box,{left:mx-dx-2,right:mx+dx+2,top:my-dy-2,bottom:my+dy+2});
      // Crossing an edge shows the clipped remainder at the opposite edge. The
      // same shifted bounds participate in lightning and pointer hit tests.
      this.edgeShift=this.box.left<0?w:this.box.right>w?-w:0;
    }
    refreshSprite() {
      if(this.paintAge<1/22) return;
      this.paintAge=0;
      const c=this.sprite.getContext("2d");
      c.setTransform(1,0,0,1,0,0); c.clearRect(0,0,this.sprite.width,this.sprite.height);
      c.translate(DRAW_ORIGIN.x,DRAW_ORIGIN.y); paintAnimal(c,this);
    }
    draw(c) {
      this.refreshSprite();
      const g=this.rig;
      c.save();
      c.translate(Math.round(g.x),Math.round(g.y)); c.rotate(g.angle); c.scale(g.k,g.k);
      c.drawImage(this.sprite,-DRAW_ORIGIN.x,-DRAW_ORIGIN.y); c.restore();
      if(this.edgeShift) {
        c.save(); c.translate(Math.round(g.x+this.edgeShift),Math.round(g.y));
        c.rotate(g.angle); c.scale(g.k,g.k);
        c.drawImage(this.sprite,-DRAW_ORIGIN.x,-DRAW_ORIGIN.y); c.restore();
      }
    }
    shadow(c) {
      const g=this.rig, length=(this.kind==="elephant"?32:24)*g.k;
      const alpha=clamp(.25-this.lift*.002,.06,.25);
      c.globalAlpha=alpha;
      const x=g.x-length*.24, y=g.y+this.lift+1, radius=length*1.13;
      pixelOval(c,"#493631",x,y,radius,Math.max(1,length*.125));
      if(this.edgeShift) pixelOval(c,"#493631",x+this.edgeShift,y,radius,Math.max(1,length*.125));
      c.globalAlpha=1;
    }
  }

  class Lion extends Animal {
    constructor(id,start,lane,scale,female) {
      super("lion",id,start,lane,scale,.0062);
      this.female=female; this.action=female?"Following":"Patrolling";
    }
    decide(world) {
      const k=world.weather.kind, wet=world.season.wetness, r=this.random.next();
      if(k==="tornado"||k==="storm") this.state("Seeking cover",1.22,3,6);
      else if(r<(1-wet)*.35) this.state("Scent checking",.50,1.7,3.7);
      else if(r>.83) this.state("Scanning",.38,1.1,2.8);
      else this.state(this.female?"Following":"Patrolling",1,4,9);
    }
  }
  class Elephant extends Animal {
    constructor(id,start,lane,scale,young) {
      super("elephant",id,start,lane,scale,.0047);
      this.young=young; this.action=young?"Following":"Browsing";
    }
    decide(world) {
      const r=this.random.next(), wet=world.season.wetness;
      const nearWater=[.205,.616,.804].some(x=>Math.abs(this.x-x)<.068);
      if(world.weather.kind==="tornado") this.state("Moving to cover",1.20,4,7);
      else if(nearWater && r<.82-wet*.30) this.state("Drinking",.24,2.5,5.2);
      else if(r<.32+wet*.14) this.state("Browsing",.63,3,6);
      else this.state(this.young?"Following":"Walking",1,4,10);
    }
  }
  class Leopard extends Animal {
    constructor(id,start,lane,scale) {
      super("leopard",id,start,lane,scale,id%2?.0134:.0151);
      this.climbing=false; this.climbAge=0; this.cooldown=2; this.action=id%2?"Stalking":"Loping";
    }
    decide(world) {
      if(["heavy","storm","tornado"].includes(world.weather.kind)) this.state("Seeking cover",1.16,3,6);
      else if(this.random.next()<.52-world.season.wetness*.17) this.state("Stalking",.56,3,6);
      else this.state("Loping",1.16,4,9);
    }
    update(dt,world) {
      if(this.climbing) {
        this.climbAge+=dt;
        const t=this.climbAge, end=this.perchDuration+2.2;
        let level,angle;
        if(t<2.2) {
          const q=t/2.2; level=q*q*(3-2*q); angle=-.88*Math.sin(q*Math.PI);
          this.action="Climbing";
        } else if(t<end) { level=1; angle=-.055; this.action="Perched"; }
        else {
          const q=clamp((t-end)/2.2,0,1); level=1-q*q*(3-2*q); angle=.80*Math.sin(q*Math.PI);
          this.action="Descending";
        }
        const tree=world.land.treePositions[this.treeIndex];
        this.x=tree.x-.012+level*tree.height*.16/world.w;
        this.lift=level*((this.lane-tree.base)*world.h+tree.height*.56);
        this.angle=angle; this.speed=this.rate*(this.action==="Perched"?.08:.53); this.animate(dt);
        if(t>=end+2.2) {
          this.climbing=false; this.lift=0; this.angle=0; this.cooldown=18; this.decide(world);
        }
        return;
      }
      this.cooldown-=dt;
      const old=this.x;
      super.update(dt,world);
      if(this.cooldown>0) return;
      for(const [i,tree] of world.land.treePositions.entries()) {
        const entry=tree.x-.012;
        if(old<=entry && this.x>entry) {
          const occupied=world.animals.some(a=>a!==this&&a.climbing&&a.treeIndex===i);
          if(!occupied) {
            this.treeIndex=i; this.climbAge=0; this.climbing=true;
            this.perchDuration=this.random.between(1.6,4.1)+(world.weather.kind==="rain"?2:0);
          }
          break;
        }
      }
    }
  }

  class SeasonManager {
    constructor(onChange) {
      this.name="dry"; this.wetness=0; this.remaining=60; this.onChange=onChange;
    }
    set(name) {
      if(name===this.name) return;
      this.name=name; this.remaining=60; this.onChange(name);
    }
    toggle() { this.set(this.name==="dry"?"wet":"dry"); }
    update(dt) {
      this.remaining-=dt;
      if(this.remaining<=0) {
        const over=-this.remaining;
        this.toggle(); this.remaining-=over;
      }
      // Presentation interpolates separately from the clock. Both endpoints are
      // cached paintings, so crossing a season boundary never rebuilds a habitat.
      this.blend(dt);
    }
    blend(dt) {
      const target=this.name==="wet"?1:0;
      this.wetness=approach(this.wetness,target,1.18,dt);
      if(Math.abs(this.wetness-target)<.002) this.wetness=target;
    }
  }

  const DUST=0, DROP=1, SPLASH=2, FLAKE=3, DEBRIS=4;
  class ParticleSystem {
    constructor(capacity=1100) {
      // [0, count) is live. The remainder is a free list in the same array.
      this.slots=Array.from({length:capacity},()=>({type:0,x:0,y:0,vx:0,vy:0,age:0,life:0,
        size:0,floor:0,phase:0,band:0,altitude:0}));
      this.count=0; this.fraction=0; this.random=new Random(883442);
    }
    clear() { this.count=0; this.fraction=0; }
    remove(i) {
      const last=--this.count, removed=this.slots[i];
      this.slots[i]=this.slots[last]; this.slots[last]=removed;
    }
    emit(kind,world,scattered=false) {
      if(this.count===this.slots.length) return;
      const p=this.slots[this.count++], r=this.random, w=world.w, h=world.h, rain=kind==="rain"||kind==="heavy"||kind==="storm";
      p.age=0; p.phase=r.next()*TAU; p.band=r.int(0,2); p.altitude=0;
      p.size=r.between(.65,1.54)*clamp(w/870,.55,1.2);
      p.floor=r.between(.615,.995)*h; p.x=r.between(-.12,1.16)*w;
      p.vx=0; p.vy=0; p.y=scattered?r.between(0,p.floor):-r.next()*h*.08; p.life=12;
      if(rain) {
        p.type=DROP;
        p.vy=h*(kind==="rain"?1.02:kind==="heavy"?1.65:1.36)*r.between(.65,1.31);
        p.vx=-h*(kind==="rain"?.15:kind==="heavy"?.40:.52);
      } else if(kind==="snow") {
        p.type=FLAKE; p.vx=-h*.023; p.vy=h*r.between(.064,.157); p.life=18;
      } else if(kind==="tornado") {
        p.type=DEBRIS; p.altitude=r.between(.005,scattered?.95:.43); p.vy=r.between(.075,.24);
        p.size*=r.between(.88,2.2); p.life=r.between(2.1,5.2);
      } else {
        p.type=DUST; p.x=r.next()*w; p.y=r.between(.54,.99)*h;
        p.vx=w*r.between(.004,.014); p.vy=-h*r.between(.007,.021); p.life=r.between(2.7,7);
        if(scattered) p.age=r.next()*p.life*.65;
      }
    }
    update(dt,world) {
      const weather=world.weather, kind=weather.kind, w=world.w, h=world.h, time=world.time;
      const area=clamp(w*h/(880*310),.43,1.35);
      this.fraction+=CONDITIONS[kind].rate*area*dt;
      const total=Math.floor(this.fraction); this.fraction-=total;
      for(let i=0;i<total;i++) this.emit(kind,world);
      for(let i=0;i<this.count;) {
        const p=this.slots[i]; p.age+=dt;
        if(p.type===DEBRIS) {
          p.altitude+=p.vy*dt; p.phase+=dt*(4.6-p.altitude*1.8);
          const a=clamp(p.altitude,0,1);
          const radius=weather.vortexRadius(a,world)*(.8+.14*p.band);
          p.x=weather.vortexAxis(a,world)+Math.cos(p.phase)*radius;
          p.y=weather.vortex.y*h-a*weather.vortexHeight(world)+Math.sin(p.phase)*radius*.17;
        } else {
          p.x+=p.vx*dt; p.y+=p.vy*dt;
          if(p.type===FLAKE) p.x+=Math.sin(time*1.6+p.phase)*dt*h*.049;
          if(p.type===DUST) p.y+=Math.sin(time*1.1+p.phase)*dt*h*.007;
          if(p.type===DROP&&p.y>=p.floor) {
            // Reuse the falling drop itself for the short-lived impact ripple.
            p.type=SPLASH; p.y=p.floor; p.age=0; p.life=.24+this.random.next()*.17; p.vx=p.vy=0;
          }
        }
        if(p.age>=p.life||p.y>h+4||p.x<-w*.18||p.x>w*1.23||p.altitude>=1||(p.type===FLAKE&&p.y>p.floor)) this.remove(i);
        else i++;
      }
    }
    draw(c,world) {
      const kind=world.weather.kind;
      if(kind==="rain"||kind==="heavy"||kind==="storm") {
        const tones=["#b4c4c369","#ced7cf95","#e5e1d3ae"];
        for(let band=0;band<3;band++) {
          c.beginPath(); c.strokeStyle=tones[band]; c.lineWidth=band===2?1.3:.85;
          for(let i=0;i<this.count;i++) {
            const p=this.slots[i]; if(p.band!==band) continue;
            if(p.type===DROP) {
              const exposure=(.017+.004*band)*p.size;
              c.moveTo(Math.round(p.x),Math.round(p.y)); c.lineTo(Math.round(p.x-p.vx*exposure),Math.round(p.y-p.vy*exposure));
            } else if(p.type===SPLASH) {
              const t=p.age/p.life,spread=(1+t*4)*p.size;
              c.moveTo(p.x-spread,p.y-t); c.lineTo(p.x-spread*.5,p.y+.5); c.lineTo(p.x+spread,p.y);
              if(t<.35) { c.moveTo(p.x+2,p.y-1); c.lineTo(p.x+3.5,p.y-3); }
            }
          }
          c.stroke();
        }
        return;
      }
      for(let i=0;i<this.count;i++) {
        const p=this.slots[i], x=Math.round(p.x),y=Math.round(p.y);
        if(p.type===DUST) {
          c.globalAlpha=Math.min(1,p.age,p.life-p.age)*(.32+.21*(1+Math.sin(world.time*1.6+p.phase)));
          c.fillStyle=p.band===1?"#fff2b0":"#ffe3a0"; c.fillRect(x,y,Math.max(1,Math.round(p.size*1.35)),1);
        } else if(p.type===FLAKE) {
          c.globalAlpha=.59+p.band*.17; c.fillStyle="#f6f1e3";
          const size=Math.max(1,Math.round(p.size*1.55));
          c.fillRect(x,y,size,size);
          if(p.band===2&&p.size>1.1) { c.fillRect(x-1,y+1,size+2,1); c.fillRect(x+1,y-1,1,size+2); }
        } else if(p.type===DEBRIS) {
          c.globalAlpha=clamp(Math.min(p.age*3,p.life-p.age),0,1)*.86;
          const tone=p.band===0?"#5f5346":p.band===1?"#bb9a68":"#d1bb8e";
          stroke(c,tone,Math.max(1,p.size*.55),[x,y,x+Math.cos(p.phase*2.3)*p.size*2,y+Math.sin(p.phase*2.3)*p.size]);
        }
      }
      c.globalAlpha=1;
    }
  }

  class WeatherManager {
    constructor(onChange,onThunder) {
      this.kind="sunny"; this.style={...CONDITIONS.sunny}; this.from={...this.style}; this.transition=1;
      this.pool=new ParticleSystem(); this.random=new Random(778192); this.onChange=onChange; this.onThunder=onThunder;
      this.bolt=null; this.strikeIn=2; this.water=0; this.snowCover=0;
      this.vortex={x:.32,y:.81,target:-1}; this.cloudCanvas=null;
    }
    set(kind,world) {
      if(kind===this.kind || !CONDITIONS[kind] || (kind==="snow" && world.season.name==="wet")) return;
      this.from={...this.style}; this.kind=kind; this.transition=0;
      this.pool.clear(); this.bolt=null; this.strikeIn=this.random.between(.8,1.8);
      const samples=Math.round(CONDITIONS[kind].rate*.66*clamp(world.w/870,.5,1.2));
      for(let i=0;i<samples;i++) this.pool.emit(kind,world,true);
      this.onChange(kind);
    }
    resize(w,h) {
      this.pool.clear(); this.bolt=null;
      const image=surface(w,Math.max(2,Math.ceil(h*.32))), c=image.getContext("2d");
      const bitmap=c.createImageData(w,image.height), random=new Random(5765);
      const field=Array.from({length:32*32},()=>random.next());
      // A periodic value-noise field gives the moving bank a seamless edge.
      const noise=(u,v,period)=>{
        const nx=u*period,ny=v*period,ix=Math.floor(nx),iy=Math.floor(ny);
        const fx=nx-ix,fy=ny-iy,sx=fx*fx*(3-2*fx),sy=fy*fy*(3-2*fy);
        const x0=mod(ix,period),x1=mod(ix+1,period),y0=mod(iy,32)*32,y1=mod(iy+1,32)*32;
        return lerp(lerp(field[y0+x0],field[y0+x1],sx),lerp(field[y1+x0],field[y1+x1],sx),sy);
      };
      const shades=[[73,80,95],[83,89,104],[93,98,111],[104,107,119],[119,120,130],[137,136,142],[155,151,153]];
      for(let x=0;x<w;x++) {
        const u=x/w,edge=.102+.135*noise(u,.37,7)+.052*noise(u,.68,19);
        for(let y=0;y<image.height;y++) {
          const v=y/h, turbulence=noise(u+.25,v*1.45+.15,8)*.62+noise(u,v*2.2+.6,23)*.38;
          const depth=edge-v+(turbulence-.47)*.14;
          if(depth<0) continue;
          const light=clamp(.25+turbulence*.76+(1-clamp(depth/.14,0,1))*.35-.18*Math.cos(v*19+u*TAU),0,1);
          const shade=shades[Math.min(6,Math.floor(light*6.6))],i=(y*w+x)*4;
          bitmap.data[i]=shade[0]; bitmap.data[i+1]=shade[1]; bitmap.data[i+2]=shade[2];
          bitmap.data[i+3]=Math.round(245*clamp(depth/.008,0,1));
        }
      }
      c.putImageData(bitmap,0,0);
      this.cloudCanvas=image;
    }
    blend(dt) {
      if(this.transition>=1) return;
      this.transition=Math.min(1,this.transition+dt*.70);
      const t=this.transition*this.transition*(3-2*this.transition), b=CONDITIONS[this.kind], a=this.from;
      for(const key of ["cover","wind","wash"]) this.style[key]=lerp(a[key],b[key],t);
      for(const key of ["sky","light","tint"]) this.style[key]=colorMix(a[key],b[key],t);
    }
    update(dt,world) {
      this.blend(dt);
      const kind=this.kind;
      const targetWater=kind==="rain"?.52:kind==="heavy"||kind==="storm"?1:0;
      this.water=approach(this.water,targetWater,targetWater>this.water?.38:.12,dt);
      this.snowCover=approach(this.snowCover,kind==="snow"?1:0,.27,dt);
      if(kind==="tornado") this.chase(dt,world);
      this.pool.update(dt,world);
      if(kind==="storm") {
        this.strikeIn-=dt;
        if(this.bolt) {
          this.bolt.life-=dt;
          if(this.bolt.life<=0 || !this.isClear(this.bolt,world)) this.bolt=null;
        }
        if(this.strikeIn<=0) {
          this.makeBolt(world);
          this.strikeIn=this.random.between(3.9,7.1);
        }
      }
    }
    chase(dt,world) {
      // Choose the closest visible animal in 2D (feet projected onto the plain).
      // A capped approach keeps the funnel slower than a normally walking adult.
      const v=this.vortex, w=world.w,h=world.h;
      let target=null, best=Infinity;
      for(const a of world.animals) {
        if(a.x<0||a.x>1) continue;
        const dx=(a.x-v.x)*w, dy=(a.lane-v.y)*h, dist=dx*dx+dy*dy;
        if(dist<best) { best=dist; target=a; }
      }
      if(!target) return;
      v.target=target.id;
      const distance=Math.sqrt(best);
      const step=Math.min(1,w*.0034*dt/Math.max(distance,.01));
      v.x+=(target.x-v.x)*step; v.y+=(target.lane-v.y)*step;
    }
    vortexHeight(world) { return world.h*(this.vortex.y-.15); }
    vortexRadius(a,world) { return Math.min(world.w*.145,world.h*.36)*(.038+Math.pow(a,1.5)*.962); }
    vortexAxis(a,world) {
      return this.vortex.x*world.w+world.h*(a*.11+Math.sin(a*7.4+world.time*1.12)*(.015+.036*Math.sin(a*Math.PI)));
    }
    drawCloudCeiling(c,w,h,time) {
      if(!this.cloudCanvas) return;
      const dx=Math.round(mod(time*(.7+this.style.wind*.38),w));
      c.globalAlpha=this.style.cover*.77;
      c.drawImage(this.cloudCanvas,-dx,0); c.drawImage(this.cloudCanvas,w-dx,0);
      c.globalAlpha=1;
    }
    drawFunnel(c,world) {
      if(this.kind!=="tornado") return;
      const {h,time}=world, top=this.vortex.y*h, height=this.vortexHeight(world);
      c.globalAlpha=.24; pixelOval(c,"#5a514c",this.vortex.x*world.w,top+2,h*.075,h*.013);
      for(let i=Math.round(height);i>=0;i-=2) {
        const a=i/height,r=this.vortexRadius(a,world),x=this.vortexAxis(a,world),y=top-i;
        const undulation=.96+.045*Math.sin(a*26-time*3.1),width=r*undulation;
        c.globalAlpha=.21; c.fillStyle="#b6ad9c";
        c.fillRect(Math.round(x-width*1.08),Math.round(y),Math.round(width*2.16)+1,2);
        c.globalAlpha=.70; c.fillStyle="#786f68";
        c.fillRect(Math.round(x-width),Math.round(y),Math.round(width*2)+1,2);
        c.globalAlpha=.44; c.fillStyle="#a79d8d";
        c.fillRect(Math.round(x-width*.87),Math.round(y),Math.round(width*1.37)+1,2);
      }
      // Tilt the visible halves of elliptical ribbons in depth. The different
      // heights move through the column and curl around its shifting centerline.
      for(let i=0;i<13;i++) {
        const level=mod(i/13+time*.073,1), upper=[],lower=[];
        for(let j=0;j<=16;j++) {
          const p=j/16, angle=Math.PI*p;
          const a=clamp(level+(p-.5)*.095,0,1);
          const r=this.vortexRadius(a,world), x=this.vortexAxis(a,world)-Math.cos(angle)*r;
          const y=top-height*a+Math.sin(angle)*r*.155;
          upper.push(x,y);
          lower.unshift(x,y+height*(.005+.022*a)*Math.sin(angle));
        }
        c.globalAlpha=.51;
        polygon(c,i%3===0?"#c5b8a2":i%3===1?"#665e59":"#b3a796",[...upper,...lower]);
      }
      const capX=this.vortexAxis(1,world), capY=top-height, capR=this.vortexRadius(1,world);
      for(let i=0;i<9;i++) {
        const u=(i-4)/4,travel=Math.sin(time*1.22+i*.63);
        c.globalAlpha=.28; pixelOval(c,"#827b75",capX+u*capR*.86,capY+Math.abs(u)*3+travel*2,capR*.27,Math.max(2,capR*(.085+.035*travel)));
      }
      for(let i=0;i<9;i++) {
        const a=time*2.1+i*2.4,r=h*(.019+(i%4)*.008);
        c.globalAlpha=.20+.14*(1+Math.sin(a));
        pixelOval(c,i%3?"#a28b6e":"#c0a782",this.vortex.x*world.w+Math.cos(a)*r,top+Math.sin(a)*r*.22-r*.16,r*.47,r*.27);
      }
      c.globalAlpha=1;
    }
    makeBolt(world) {
      const w=world.w,h=world.h, margin=Math.max(6,w*.008);
      // Project every animated silhouette onto X, inflate for motion and glow,
      // and subtract the union from the screen. Every branch stays in ONE gap.
      const blocked=[];
      const block=(box,shift)=>{
        const l=Math.max(0,box.left+shift-margin),r=Math.min(w,box.right+shift+margin);
        if(l<r) blocked.push([l,r]);
      };
      for(const a of world.animals) {
        block(a.box,0);
        if(a.edgeShift) block(a.box,a.edgeShift);
      }
      blocked.sort((a,b)=>a[0]-b[0]);
      const gaps=[]; let edge=3;
      for(const [left,right] of blocked) {
        if(left-edge>=13) gaps.push([edge,left]);
        edge=Math.max(edge,right);
      }
      if(w-3-edge>=13) gaps.push([edge,w-3]);
      if(!gaps.length) { this.bolt=null; return; }
      const total=gaps.reduce((sum,[l,r])=>sum+r-l,0);
      let roll=this.random.next()*total, chosen=gaps[0];
      for(const gap of gaps) { chosen=gap; roll-=gap[1]-gap[0]; if(roll<=0) break; }
      const [l,r]=chosen, lo=l+3,hi=r-3;
      const base=this.random.between(lo+(hi-lo)*.22,hi-(hi-lo)*.22), reach=Math.min((hi-lo)*.43,w*.055);
      const points=[],forks=[];
      for(let j=0;j<=11;j++) {
        const t=j/11;
        const x=clamp(base+Math.sin(t*6+.5)*reach*.56+this.random.between(-.65,.65)*reach,lo,hi);
        const y=h*(.045+t*.739);
        points.push(Math.round(x),Math.round(y));
        if(j===3||j===7) {
          const side=j===3?1:-1;
          forks.push([x,y,clamp(x+side*reach*.45,lo,hi),y+h*.027,clamp(x+side*reach*.26,lo,hi),y+h*.047,
            clamp(x+side*reach*.85,lo,hi),y+h*.105]);
        }
      }
      this.bolt={left:l,right:r,points,forks,life:.22};
      this.onThunder();
    }
    isClear(bolt,world) {
      for(const a of world.animals) {
        const b=a.box;
        if(b.right>=bolt.left&&b.left<=bolt.right) return false;
        if(a.edgeShift&&b.right+a.edgeShift>=bolt.left&&b.left+a.edgeShift<=bolt.right) return false;
      }
      return true;
    }
    drawLight(c,world) {
      const bolt=this.bolt;
      // Recheck at paint time, including after a wrap, resize or a climbing turn.
      if(!bolt||!this.isClear(bolt,world)) return;
      const t=bolt.life/.22;
      c.globalAlpha=.105*t; c.fillStyle="#ede6ff"; c.fillRect(0,0,world.w,world.h);
      c.globalAlpha=t*.40; stroke(c,"#eee0ff",4,bolt.points);
      c.globalAlpha=.38+.62*t; stroke(c,"#fff9ed",1.5,bolt.points);
      for(const fork of bolt.forks) stroke(c,"#e7dcf4",.9,fork);
      c.globalAlpha=1;
    }
    grade(c,w,h) {
      if(this.style.wash<.002) return;
      c.globalCompositeOperation="multiply"; c.globalAlpha=this.style.wash;
      c.fillStyle=this.style.tint; c.fillRect(0,0,w,h);
      c.globalCompositeOperation="source-over"; c.globalAlpha=1;
    }
  }

  // All audio is synthesized locally. The single looping noise buffer is shared
  // by the wind, rainfall and thunder voices, and idle audio contexts suspend.
  class Soundscape {
    constructor() { this.enabled=false; this.context=null; this.nextBird=5; this.noiseSeed=new Random(66127); }
    init() {
      const Audio=window.AudioContext||window.webkitAudioContext;
      if(!Audio) return false;
      const ctx=this.context=new Audio();
      this.volume=ctx.createGain(); this.volume.gain.value=0; this.volume.connect(ctx.destination);
      this.buffer=ctx.createBuffer(1,ctx.sampleRate*3,ctx.sampleRate);
      const data=this.buffer.getChannelData(0); let drift=0;
      for(let i=0;i<data.length;i++) {
        const white=this.noiseSeed.next()*2-1;
        drift=(drift+.035*white)/1.035; data[i]=drift*2.1+white*.26;
      }
      this.wind=ctx.createBufferSource(); this.wind.buffer=this.buffer; this.wind.loop=true;
      this.filter=ctx.createBiquadFilter(); this.filter.type="lowpass"; this.filter.frequency.value=640;
      this.wind.connect(this.filter); this.filter.connect(this.volume); this.wind.start();
      return true;
    }
    async toggle() {
      if(!this.context&&!this.init()) return false;
      const ctx=this.context;
      if(this.enabled) {
        this.enabled=false; this.volume.gain.setTargetAtTime(0,ctx.currentTime,.03); await ctx.suspend();
      } else { await ctx.resume(); this.enabled=true; this.volume.gain.setTargetAtTime(.12,ctx.currentTime,.2); }
      return this.enabled;
    }
    weather(kind) {
      if(!this.context) return;
      const frequencies={sunny:630,rain:3700,heavy:5900,snow:450,storm:3400,tornado:1250};
      this.filter.frequency.setTargetAtTime(frequencies[kind],this.context.currentTime,.48);
    }
    bird() {
      const c=this.context, t=c.currentTime, o=c.createOscillator(), gain=c.createGain();
      o.type="sine"; o.frequency.setValueAtTime(1750+this.noiseSeed.next()*420,t);
      o.frequency.exponentialRampToValueAtTime(2780,t+.10); o.frequency.exponentialRampToValueAtTime(1970,t+.20);
      gain.gain.setValueAtTime(.001,t); gain.gain.exponentialRampToValueAtTime(.085,t+.045);
      gain.gain.exponentialRampToValueAtTime(.001,t+.22);
      o.connect(gain); gain.connect(this.volume); o.start(t); o.stop(t+.24);
      o.onended=()=>{ o.disconnect(); gain.disconnect(); };
    }
    update(dt,kind) {
      if(!this.enabled||kind!=="sunny") return;
      this.nextBird-=dt;
      if(this.nextBird<0) { this.bird(); this.nextBird=this.noiseSeed.between(3.4,8.7); }
    }
    thunder() {
      if(!this.enabled) return;
      const c=this.context,t=c.currentTime,source=c.createBufferSource(),f=c.createBiquadFilter(),g=c.createGain();
      source.buffer=this.buffer; f.type="lowpass"; f.frequency.value=130;
      g.gain.setValueAtTime(.001,t); g.gain.exponentialRampToValueAtTime(1.6,t+.24); g.gain.exponentialRampToValueAtTime(.003,t+1.8);
      source.connect(f); f.connect(g); g.connect(this.volume); source.start(); source.stop(t+1.85);
      source.onended=()=>{ source.disconnect(); f.disconnect(); g.disconnect(); };
    }
    syncPlayback(active) {
      if(!this.enabled) return;
      if(active) this.context.resume().catch(()=>{}); else this.context.suspend().catch(()=>{});
    }
  }

  function instrumentIcons() {
    for(const node of $$("canvas[data-icon]")) paintIcon(node,node.dataset.icon);
  }
  function replaceIcon(button, kind) {
    const canvas=button.querySelector("canvas"); canvas.dataset.icon=kind; paintIcon(canvas,kind);
  }
  function setText(node,value) { if(node.textContent!==value) node.textContent=value; }
  function timecode(seconds) {
    const part=n=>String(Math.floor(n)).padStart(2,"0");
    return part(seconds/3600)+":"+part(seconds/60%60)+":"+part(seconds%60);
  }
  function specimen(kind) {
    const img=surface(127,92),c=img.getContext("2d");
    c.translate(DRAW_ORIGIN.x,DRAW_ORIGIN.y);
    paintAnimal(c,{kind,phase:.55,artTime:1.3,action:"Walking",young:false,female:false,offset:0});
    return img;
  }

  class Observatory {
    constructor() {
      this.canvas=$("#habitat"); this.c=this.canvas.getContext("2d",{alpha:false}); this.frame=$("#viewfinder");
      this.land=new Landscape(); this.sound=new Soundscape();
      this.season=new SeasonManager(name=>this.seasonChanged(name));
      this.weather=new WeatherManager(kind=>this.weatherChanged(kind),()=>this.sound.thunder());
      this.animals=[
        new Lion(0,.151,.800,.82,true),new Lion(1,.257,.868,1.03,false),
        new Elephant(2,.399,.704,.68,true),new Elephant(3,.506,.760,1.13,false),
        new Leopard(4,.692,.892,.87),new Leopard(5,.858,.737,.70)
      ];
      this.animals[0].leader=this.animals[1]; this.animals[2].leader=this.animals[3];
      this.order=this.animals.slice().sort((a,b)=>a.lane-b.lane);
      this.plates={lion:specimen("lion"),elephant:specimen("elephant"),leopard:specimen("leopard")};
      this.time=0; this.paused=false; this.rate=1; this.lastFrame=0; this.fps=60; this.hudAge=1; this.raf=0;
      this.debug=false; this.expanded=false; this.dragPoint=null; this.hover=null;
      this.w=0; this.h=0; this.guideKind="lion"; this.guide=$("#guide-sprite");
      this.dialog=$("dialog"); this.tip=$("#animal-tip"); this.diagnostics=$("#debug-panel");
      this.elapsed=$("#elapsed"); this.seasonClock=$("#season-clock"); this.progress=$("#cycle-fill");
      this.count=$("#animal-count"); this.announcement=$("#announcement");
      this.weatherButtons=$$("[data-weather]"); this.seasonButtons=$$("[data-season]"); this.guideButtons=$$("[data-guide-species]");
      this.loop=this.loop.bind(this);
      this.resize(); this.drawPortraits(); this.bind();
      for(let i=0;i<29;i++) this.weather.pool.emit("sunny",this,true);
      this.render(); this.updateHud(); this.raf=requestAnimationFrame(this.loop);
    }
    resize() {
      const rect=this.frame.getBoundingClientRect();
      if(!rect.width||!rect.height) return;
      // A bounded pixel-art backing store makes cost independent of high-DPI panels.
      const w=Math.round(clamp(rect.width*.79,352,1080)), h=Math.max(36,Math.round(w*rect.height/rect.width));
      if(w===this.w&&h===this.h) return;
      this.w=w; this.h=h; this.canvas.width=w; this.canvas.height=h;
      this.c.imageSmoothingEnabled=false;
      this.animalUnit=w/900*(rect.width<530?1.09:1);
      this.land.resize(w,h); this.weather.resize(w,h);
      for(const a of this.animals) a.place(this);
      instrumentIcons();
    }
    drawPortraits() {
      const crops={lion:[9,-46,38,37],elephant:[6,-66,55,54],leopard:[3,-41,39,38]};
      const fields={lion:"#3b3127",elephant:"#343137",leopard:"#353329"};
      for(const node of $$("[data-portrait]")) {
        const kind=node.dataset.portrait, [x,y,w,h]=crops[kind];
        node.width=50; node.height=40;
        const c=node.getContext("2d"); c.imageSmoothingEnabled=false;
        c.fillStyle=fields[kind]; c.fillRect(0,0,50,40);
        c.drawImage(this.plates[kind],x+DRAW_ORIGIN.x,y+DRAW_ORIGIN.y,w,h,5,2,40,38);
      }
    }
    bind() {
      for(const b of this.weatherButtons) b.addEventListener("click",()=>this.weather.set(b.dataset.weather,this));
      for(const b of this.seasonButtons) b.addEventListener("click",()=>this.season.set(b.dataset.season));
      $("#pause-toggle").addEventListener("click",()=>this.togglePause());
      $("#speed-toggle").addEventListener("click",()=>this.changeSpeed());
      $("#expand-toggle").addEventListener("click",()=>this.toggleExpand());
      $("#sound-toggle").addEventListener("click",()=>this.toggleSound());
      $("#guide-toggle").addEventListener("click",()=>this.openGuide(this.guideKind));
      $("#guide-close").addEventListener("click",()=>this.dialog.close());
      for(const b of $$("[data-species]")) b.addEventListener("click",()=>this.openGuide(b.dataset.species));
      for(const b of this.guideButtons) b.addEventListener("click",()=>this.setGuide(b.dataset.guideSpecies));
      this.dialog.addEventListener("click",e=>{
        if(e.target!==this.dialog) return;
        const r=this.dialog.getBoundingClientRect();
        if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) this.dialog.close();
      });
      this.canvas.addEventListener("pointermove",e=>this.pointAt(e));
      this.canvas.addEventListener("pointerleave",()=>{ this.land.pointer=0; this.clearHover(); });
      this.canvas.addEventListener("pointerdown",e=>{ this.dragPoint=[e.clientX,e.clientY]; });
      this.canvas.addEventListener("pointercancel",()=>{ this.dragPoint=null; this.clearHover(); });
      this.canvas.addEventListener("pointerup",e=>{
        if(this.dragPoint&&Math.hypot(e.clientX-this.dragPoint[0],e.clientY-this.dragPoint[1])<9) {
          const animal=this.hit(e); if(animal) this.openGuide(animal.kind);
        }
        this.dragPoint=null;
      });
      window.addEventListener("keydown",e=>this.key(e));
      // Coalesce a drag-resize into one cache rebuild after layout settles.
      let resizing=0;
      this.observer=new ResizeObserver(()=>{
        clearTimeout(resizing);
        resizing=setTimeout(()=>{ this.resize(); this.render(); this.updateHud(); },65);
      });
      this.observer.observe(this.frame);
      document.addEventListener("visibilitychange",()=>{
        cancelAnimationFrame(this.raf); this.lastFrame=0;
        this.sound.syncPlayback(!document.hidden&&!this.paused);
        if(!document.hidden) this.raf=requestAnimationFrame(this.loop);
      });
    }
    react() { for(const a of this.animals) a.react(this); }
    weatherChanged(kind) {
      for(const b of this.weatherButtons) b.setAttribute("aria-pressed",String(b.dataset.weather===kind));
      this.react(); this.sound.weather(kind); this.hudAge=1;
      this.announcement.textContent=CONDITIONS[kind].name+" weather selected.";
    }
    seasonChanged(name) {
      for(const b of this.seasonButtons) {
        b.setAttribute("aria-pressed",String(b.dataset.season===name));
        paintIcon(b.querySelector("canvas"),b.querySelector("canvas").dataset.icon);
      }
      const snow=this.weatherButtons.find(b=>b.dataset.weather==="snow");
      snow.disabled=name==="wet"; snow.title=snow.disabled?"Snow is available in the dry season":"Snow (4, dry season)";
      if(name==="wet"&&this.weather.kind==="snow") this.weather.set("rain",this);
      this.react(); this.hudAge=1;
      this.announcement.textContent=(name==="wet"?"Wet":"Dry")+" season selected. Next change in 60 simulation seconds.";
    }
    togglePause() {
      this.paused=!this.paused;
      const b=$("#pause-toggle");
      b.setAttribute("aria-pressed",String(this.paused)); b.setAttribute("aria-label",this.paused?"Resume simulation":"Pause simulation");
      setText($("#pause-label"),this.paused?"Resume":"Pause"); replaceIcon(b,this.paused?"play":"pause");
      $("#live-lamp").classList.toggle("paused",this.paused);
      setText($("#live-label"),this.paused?"Paused":"Live"); this.sound.syncPlayback(!this.paused&&!document.hidden);
      this.hudAge=1;
    }
    changeSpeed() {
      this.rate=this.rate===1?2:this.rate===2?.5:1;
      setText($("#speed-label"),this.rate+"×");
      $("#speed-toggle").setAttribute("aria-label","Simulation speed, "+this.rate+" times. Click to change.");
      this.announcement.textContent="Simulation speed "+this.rate+" times.";
    }
    toggleExpand() {
      this.expanded=!this.expanded;
      document.body.classList.toggle("expanded",this.expanded);
      const b=$("#expand-toggle"); b.setAttribute("aria-pressed",String(this.expanded));
      b.setAttribute("aria-label",this.expanded?"Restore scene":"Expand scene");
      b.title=this.expanded?"Restore scene (F or Escape)":"Expand scene (F)";
      replaceIcon(b,this.expanded?"collapse":"expand");
      this.clearHover(); this.resize(); this.render();
    }
    async toggleSound() {
      const b=$("#sound-toggle");
      if(b.disabled) return;
      b.disabled=true;
      try {
        const enabled=await this.sound.toggle();
        b.setAttribute("aria-pressed",String(enabled)); b.setAttribute("aria-label",enabled?"Mute ambient sound":"Enable ambient sound");
        replaceIcon(b,enabled?"sound":"muted"); setText($("#sound-label"),enabled?"Sound on":"Sound off");
        this.sound.weather(this.weather.kind); this.sound.syncPlayback(!this.paused&&!document.hidden);
        if(!this.sound.context) this.announcement.textContent="Audio is unavailable in this browser.";
      } catch { this.announcement.textContent="This browser could not start ambient audio."; }
      finally { b.disabled=false; }
    }
    key(e) {
      const target=e.target instanceof Element?e.target:null;
      if(e.repeat||e.ctrlKey||e.metaKey||e.altKey||target?.closest("input,textarea,select,[contenteditable=true]")) return;
      const k=e.key.toLowerCase();
      if(this.dialog.open) { if(k==="g") this.dialog.close(); return; }
      if(k>="1"&&k<="6"&&k.length===1) this.weather.set(WEATHER_KEYS[Number(k)-1],this);
      else if(k==="s") this.season.toggle();
      else if(k===" "&&!target?.closest("button,summary")) { e.preventDefault(); this.togglePause(); }
      else if(k==="f"||(k==="escape"&&this.expanded)) this.toggleExpand();
      else if(k==="m") this.toggleSound();
      else if(k==="g") this.openGuide(this.guideKind);
      else if(k==="d") { this.debug=!this.debug; this.diagnostics.hidden=!this.debug; this.updateHud(); }
    }
    hit(e) {
      const r=this.canvas.getBoundingClientRect(),x=(e.clientX-r.left)*this.w/r.width,y=(e.clientY-r.top)*this.h/r.height;
      for(let i=this.order.length-1;i>=0;i--) {
        const a=this.order[i],b=a.box;
        if(y<=b.top||y>=b.bottom) continue;
        if(x>b.left&&x<b.right) return a;
        if(a.edgeShift&&x>b.left+a.edgeShift&&x<b.right+a.edgeShift) return a;
      }
      return null;
    }
    pointAt(e) {
      if(e.pointerType==="touch") return;
      const r=this.canvas.getBoundingClientRect();
      this.land.pointer=clamp((e.clientX-r.left)/r.width-.5,-.5,.5)*9;
      const hit=this.hit(e);
      if(!hit) { this.clearHover(); return; }
      this.hover=hit; this.canvas.style.cursor="pointer"; this.positionTip();
    }
    positionTip() {
      if(!this.hover) return;
      const a=this.hover, w=this.frame.clientWidth,h=this.frame.clientHeight;
      const title=SPECIES[a.kind].name+" · "+a.action;
      setText(this.tip,title);
      this.tip.hidden=false;
      const halfWidth=this.tip.offsetWidth/2+5;
      this.tip.style.left=clamp(a.rig.x/this.w*w,halfWidth,w-halfWidth)+"px";
      this.tip.style.top=clamp(a.box.top/this.h*h-3,27,h-10)+"px";
    }
    clearHover() { this.hover=null; this.tip.hidden=true; this.canvas.style.cursor=""; }
    openGuide(kind) {
      this.clearHover(); this.setGuide(kind);
      if(!this.dialog.open) this.dialog.showModal();
      instrumentIcons(); this.updateActivity();
    }
    setGuide(kind) {
      this.guideKind=kind;
      for(const b of this.guideButtons) b.setAttribute("aria-pressed",String(b.dataset.guideSpecies===kind));
      const record=SPECIES[kind];
      setText($("#guide-name"),record.name); setText($("#guide-latin"),record.latin); setText($("#guide-description"),record.about);
      const c=this.guide.getContext("2d"); c.imageSmoothingEnabled=false; c.clearRect(0,0,180,92);
      const k=kind==="elephant"?1.08:1.36,foot=kind==="elephant"?83:76;
      ellipse(c,"#20221e",88,foot,39,3);
      c.drawImage(this.plates[kind],87-DRAW_ORIGIN.x*k,foot-DRAW_ORIGIN.y*k,127*k,92*k);
      this.updateActivity();
    }
    updateActivity() {
      const panel=$("#guide-activity"), animals=this.animals.filter(a=>a.kind===this.guideKind);
      if(!panel.children.length) {
        for(let i=0;i<2;i++) {
          const row=document.createElement("div"); row.append(document.createElement("span"),document.createElement("b")); panel.append(row);
        }
      }
      animals.forEach((a,i)=>{
        const row=panel.children[i]; setText(row.firstChild,SPECIES[a.kind].members[i]); setText(row.lastChild,a.action);
      });
    }
    step(dt) {
      this.time+=dt;
      this.season.update(dt); this.land.pan=approach(this.land.pan,this.land.pointer,2.1,dt);
      for(const a of this.animals) { a.update(dt,this); a.place(this); }
      this.weather.update(dt,this); this.sound.update(dt,this.weather.kind);
    }
    loop(now) {
      const elapsed=this.lastFrame?(now-this.lastFrame)/1000:1/60; this.lastFrame=now;
      const realDt=clamp(elapsed,0,.072);
      if(elapsed>0) this.fps=approach(this.fps,Math.min(240,1/elapsed),1.5,realDt);
      if(!this.paused) {
        // Short integration steps keep feet, particles, and contacts stable at 2×.
        const dt=realDt*this.rate, steps=Math.max(1,Math.ceil(dt/(1/30)));
        for(let i=0;i<steps;i++) this.step(dt/steps);
      } else { this.season.blend(realDt); this.weather.blend(realDt); }
      this.render(); this.hudAge+=realDt;
      if(this.hudAge>=.23) { this.updateHud(); this.hudAge=0; }
      this.raf=requestAnimationFrame(this.loop);
    }
    render() {
      const c=this.c, wet=this.season.wetness;
      this.land.drawBase(c,this.time,this.season,this.weather);
      for(const a of this.order) a.shadow(c);
      for(const a of this.order) a.draw(c);
      this.weather.drawFunnel(c,this);
      this.land.layer(c,"front",wet,this.land.pan*.90);
      this.weather.grade(c,this.w,this.h);
      this.weather.pool.draw(c,this);
      this.weather.drawLight(c,this);
    }
    updateHud() {
      setText(this.elapsed,timecode(this.time));
      setText(this.seasonClock,Math.ceil(this.season.remaining)+"s");
      this.progress.style.transform="scaleX("+clamp(this.season.remaining/60,0,1).toFixed(4)+")";
      const visible=this.animals.filter(a=>a.box.right>0&&a.box.left<this.w).length;
      setText(this.count,visible+" animals in view");
      if(this.debug) setText(this.diagnostics,Math.round(this.fps)+" FPS  ·  "+this.weather.pool.count+" / "+this.weather.pool.slots.length+" particles");
      if(this.dialog.open) this.updateActivity();
      if(this.hover) this.positionTip();
    }
  }

  new Observatory();
})();
