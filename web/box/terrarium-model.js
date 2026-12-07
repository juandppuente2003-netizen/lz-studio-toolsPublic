/* LZ Box · Terrario de acrílico con puerta deslizable (araña, insecto).
   Uniones por dentro (pestañas en ranuras cerradas) armadas en una sola dirección sobre el fondo. El frente es un marco con ventana;
   detrás corre una puerta en un canal formado por el marco (adelante) y dos rieles (atrás). La puerta descansa
   sobre un tope fijo (parte de abajo, retiene el sustrato) y sube por una ranura de la tapa. Seguro: pasador
   cuadrado que atraviesa marco y puerta. Ventilación solo con agujeros de 1–1.5 mm. */
import {frame,materialWeb,circle,rect} from './models.js?v=3.5';
function spans(L,s){const m=materialWeb(s),fit=+s.clearance,margin=m+fit,length=L-2*margin;if(length<m)throw Error('Aumenta la medida: las ranuras interiores necesitan margen y pestañas resistentes.');let n=Math.max(1,Math.round(length/(+s.finger||15)));n=Math.min(n,Math.floor(length/(m+fit)));if(n%2===0)n--;n=Math.max(n,1);return Array.from({length:(n+1)/2},(_,k)=>[margin+2*k*length/n,margin+(2*k+1)*length/n]);}

const num=(v,d)=>Number.isFinite(+v)&&v!==''&&v!==null?+v:d;
export function terrariumSpec(s){
 const t=+s.thickness,W=+s.width,D=+s.depth,H=+s.height,m=materialWeb(s,t),fit=+s.clearance,B=m+fit/2;
 const c=Math.max(.25,fit/2+.15),rail=Math.max(10,m+4),dam=num(s.terrDam,30),hole=num(s.ventHole,2),pitch=num(s.ventPitch,4.5),lift=num(s.terrLift,14),lock=s.terrLock!==false;
 const yDoor=t+c,yRail=2*t+2*c,yTop=yRail,zFloor=B+t,zTopUnder=H-B-t,zDam=zFloor+dam;
 const pin=t+Math.max(fit,0)+.6,zPin=zTopUnder-m-pin/2,winTop=Math.min(zTopUnder-m,zPin-pin/2-m),winBot=zDam+3;
 return {t,W,D,H,m,fit,B,c,rail,dam,hole,pitch,lift,lock,yDoor,yRail,yTop,zFloor,zTopUnder,zDam,pin,zPin,winTop,winBot,x0:B+t,x1:W-B-t};
}
export function validateTerrarium(s){
 const e=[];for(const k of['terrDam','ventHole','ventPitch','terrLift'])if(!Number.isFinite(+s[k])||s[k]===''||s[k]===null){e.push('Ingresa las medidas del terrario.');return e;}
 const q=terrariumSpec(s);
 if(s.measure==='inner')e.push('El terrario se mide por fuera.');
 if(q.W<60||q.D<60||q.H<80)e.push('El terrario debe medir al menos 60 × 60 × 80 mm.');
 if(q.dam<10||q.winTop-q.winBot<25)e.push('La parte fija de abajo debe medir al menos 10 mm y dejar 25 mm de ventana para la puerta.');
 if(q.hole<.8||q.hole>2.5)e.push('Los agujeros de ventilación deben medir de 0.8 a 2.5 mm.');
 if(q.pitch<q.hole+2||q.pitch>15)e.push(`La separación de los agujeros debe ser de ${(q.hole+2).toFixed(1)} a 15 mm.`);
 if(q.lift<8||q.lift>40)e.push('La puerta debe sobresalir de 8 a 40 mm arriba para agarrarla.');
 if(q.x1-q.x0-2*q.rail<20)e.push('Aumenta el ancho: la ventana de la puerta queda muy angosta.');
 if(q.D-q.yRail-q.t<30)e.push('Aumenta el fondo del terrario.');
 return e;
}
function toRects(p){const ys=[...new Set(p.map(v=>v[1]))].sort((a,b)=>a-b),out=[];for(let i=1;i<ys.length;i++){const a=ys[i-1],b=ys[i],mid=(a+b)/2,xs=[];for(let j=0;j<p.length;j++){const c=p[j],d=p[(j+1)%p.length];if((c[1]>mid)!==(d[1]>mid))xs.push(c[0]+(mid-c[1])*(d[0]-c[0])/(d[1]-c[1]));}xs.sort((a,b)=>a-b);for(let k=0;k<xs.length;k+=2)out.push([xs[k],a,xs[k+1],b]);}return out;}
function cut(r,n){if(n[0]>=r[2]||n[2]<=r[0]||n[1]>=r[3]||n[3]<=r[1])return[r];const o=[];if(n[1]>r[1])o.push([r[0],r[1],r[2],n[1]]);if(n[3]<r[3])o.push([r[0],n[3],r[2],r[3]]);const y0=Math.max(r[1],n[1]),y1=Math.min(r[3],n[3]);if(n[0]>r[0])o.push([r[0],y0,n[0],y1]);if(n[2]<r[2])o.push([n[2],y0,r[2],y1]);return o.filter(q=>q[2]-q[0]>1e-6&&q[3]-q[1]>1e-6);}
const sq=(x,y,w,h)=>rect(w,h).map(([u,v])=>[x+u,y+v]);
function grid(x0,y0,x1,y1,d,p){const out=[],nx=Math.floor((x1-x0)/p),ny=Math.floor((y1-y0)/p);if(nx<0||ny<0)return out;const ox=x0+((x1-x0)-nx*p)/2,oy=y0+((y1-y0)-ny*p)/2;for(let i=0;i<=nx;i++)for(let j=0;j<=ny;j++)out.push(circle(ox+i*p,oy+j*p,d/2,12));return out;}

export function buildTerrarium(s,box,union){
 const q=terrariumSpec(s),{t,W,D,H,m,fit,c,rail,yDoor,yRail,yTop,zFloor,zTopUnder,zDam,x0,x1,hole,pitch}=q;
 /* Uniones por dentro (pestañas en ranuras cerradas, orillas lisas) y armado en una sola dirección: con el fondo acostado,
    laterales, base, tapa y parte fija bajan sobre él, y el marco del frente cierra todo. Ninguna pieza necesita entrar de lado. */
 const B=q.B,zb=B,sl=(x,y,w,h)=>sq(x-fit/2,y-fit/2,w+fit,h+fit),zs=spans(H,s),xs=spans(x1-x0,s).map(([a,b])=>[a+x0,b+x0]);
 const wall=(id,name,y,dir)=>({id,name,w:W,h:H,p:rect(W,H),holes:[],jointHoles:[],frame:frame([0,y,0],[1,0,0],[0,0,1],[0,1,0],[0,dir,0])});
 const front=wall('front','Frente · marco con ventana',0,-1),back=wall('back','Fondo',D-t,1);
 const side=(id,name,x,dir)=>{const r=[[t,0,D-t,H]];for(const[a,b]of zs)r.push([0,a,t,b],[D-t,a,D,b]);return{id,name,w:D,h:H,p:union(r),holes:[],jointHoles:[],frame:frame([x,0,0],[0,1,0],[0,0,1],[1,0,0],[dir,0,0])};};
 const left=side('left','Lateral izquierdo · pestañas al frente y al fondo',B,-1),right=side('right','Lateral derecho · pestañas al frente y al fondo',W-B-t,1);
 for(const w of[front,back])for(const xw of[B,W-B-t])for(const[a,b]of zs){w.holes.push(sl(xw,a,t,b-a));w.jointHoles.push(w.holes.length-1);}
 const plate=(id,name,z,y0,yEnd,dir,frontTabs)=>{const r=[[x0,y0,x1,yEnd]];for(const[a,b]of xs){if(frontTabs)r.push([a,0,b,t]);r.push([a,D-t,b,D]);}for(const w of frontTabs?[front,back]:[back])for(const[a,b]of xs){w.holes.push(sl(a,z,b-a,t));w.jointHoles.push(w.holes.length-1);}
  return{id,name,w:W,h:D,p:union(r),holes:[],jointHoles:[],frame:frame([0,0,z],[1,0,0],[0,1,0],[0,0,1],[0,0,dir])};};
 const bottom=plate('bottom','Base · pestañas al frente y al fondo',zb,t,D-t,-1,true),top=plate('top','Tapa · pestañas al fondo y ventilación',zTopUnder,yTop,D-t,1,false);
 const parts=[front,back,left,right,bottom,top],acrylic=p=>(p.material='acrylic',p),span=W;
 /* Ventana del marco: la puerta queda detrás, traslapando el riel de cada lado. */
 front.holes.push(sq(x0+rail,q.winBot,x1-x0-2*rail,q.winTop-q.winBot));
 /* Ventilación: zona alta y zona baja (sobre el sustrato) en ambos laterales, y la tapa. */
 const vy0=yRail+t+m,vy1=D-t-m,rows=Math.max(2,Math.round(+s.ventRows||3));
 for(const w of[left,right])w.holes.push(...grid(vy0,zDam+m,vy1,zDam+m+(rows-1)*pitch,hole,pitch),...grid(vy0,zTopUnder-m-(rows-1)*pitch,vy1,zTopUnder-m,hole,pitch));
 top.holes.push(...grid(x0+m,yTop+m+2,x1-m,D-t-m-2,hole,pitch));
 /* Parte fija de abajo en el plano de la puerta: queda atrapada entre marco (adelante), rieles (atrás), base y puerta. */
 const dw=x1-x0-2*c,hd=zDam-zFloor;
 /* Dos dientes bajan a la base, en muescas frente a los dientes del marco: al poner el marco, las cierra. */
 const rects=toRects(bottom.p),frontTabs=rects.filter(r=>r[1]<1e-9).map(r=>[r[0],r[2]]).sort((a,b)=>a[0]-b[0]),lo=x0+c+2,hi=x1-c-2,gaps=[];
 {let a=lo;for(const[x,y]of[...frontTabs,[hi,hi]]){const b=Math.min(x-2-fit/2,hi);if(b-a>=6)gaps.push([a,b]);a=Math.max(a,y+2+fit/2);}}
 const tw=Math.min(10,...gaps.map(([a,b])=>b-a)),near=target=>gaps.slice().sort((g,h)=>Math.abs((g[0]+g[1])/2-target)-Math.abs((h[0]+h[1])/2-target))[0];
 const centers=gaps.length?[...new Set([near(x0+c+dw*.25),near(x0+c+dw*.75)])].map(([a,b])=>(a+b)/2):[];
 let base=rects;const damP=[[0,t,dw,t+hd]];
 for(const xc of centers){const n=[xc-tw/2-fit/2,t-1e-6,xc+tw/2+fit/2,2*t+c+fit/2];base=base.flatMap(r=>cut(r,n));damP.push([xc-tw/2-(x0+c),0,xc+tw/2-(x0+c),t]);}
 if(centers.length){bottom.p=union(base);}
 parts.push({id:'terr-dam',name:'Parte fija de abajo · dientes a la base',w:dw,h:hd+t,p:union(damP),holes:[],jointHoles:[],connections:['front','bottom'],frame:frame([x0+c,yDoor+t,zFloor-t],[1,0,0],[0,0,1],[0,-1,0],[0,0,1])});
 /* Rieles traseros del canal (uno por lado), de la base a la tapa. */
 /* Cada riel lleva dientes hacia su lateral (ranuras cerradas pasantes); se apoya en la base y la tapa lo detiene arriba. */
 const rh=zTopUnder-zFloor,tl=Math.min(20,Math.max(2*m,rh*.18)),tabs=[.22,.78].map(f=>zFloor+rh*f);
 for(const[id,x,side]of[['terr-rail-left',x0,left],['terr-rail-right',x1-rail,right]]){const isL=id.endsWith('left'),r=[[0,0,rail,rh]];
  for(const zc of tabs){const z0=zc-tl/2-zFloor;r.push(isL?[-t,z0,0,z0+tl]:[rail,z0,rail+t,z0+tl]);side.holes.push(sq(yRail-fit/2,zc-tl/2-fit/2,t+fit,tl+fit));side.jointHoles.push(side.holes.length-1);}
  const sh=isL?t:0;parts.push({id,name:'Riel de la puerta · dientes al lateral',w:rail+t,h:rh,p:union(r.map(([a,b,c2,d])=>[a+sh,b,c2+sh,d])),holes:[],jointHoles:[],connections:[isL?'left':'right','bottom','top'],frame:frame([x-sh,yRail+t,zFloor],[1,0,0],[0,0,1],[0,-1,0],[isL?1:-1,0,0])});}
 /* Puerta: del tope hasta arriba de la tapa, con agarradera y agujero del pasador. */
 const dh=H+q.lift-zDam,door={id:'terr-door',name:'Puerta deslizable',w:dw,h:dh,p:rect(dw,dh),holes:[circle(dw/2,dh-q.lift/2,Math.min(5,q.lift/2-2.5),24)],jointHoles:[],motion:'slide',slideAxis:[0,0,1],slideTravel:q.winTop-q.winBot+2,connections:['front'],frame:frame([x0+c,yDoor+t,zDam],[1,0,0],[0,0,1],[0,-1,0],[0,0,1])};
 parts.push(door);
 if(q.lock){const ps=q.pin,xp=W/2;front.holes.push(sq(xp-ps/2,q.zPin-ps/2,ps,ps));front.jointHoles.push(front.holes.length-1);door.holes.push(sq(xp-(x0+c)-ps/2,q.zPin-zDam-ps/2,ps,ps));door.jointHoles.push(door.holes.length-1);
  const shaft=yDoor+t+2,head=[12,6],pw=t,pp=union([[head[0]/2-pw/2,0,head[0]/2+pw/2,head[1]+shaft],[0,0,head[0],head[1]]]);
  parts.push({id:'terr-pin',name:'Pasador · seguro de la puerta',w:head[0],h:head[1]+shaft,p:pp,holes:[],jointHoles:[],motion:'slide',slideAxis:[0,-1,0],slideTravel:shaft+4,connections:['front','terr-door'],frame:frame([xp-head[0]/2,-head[1],q.zPin-t/2],[1,0,0],[0,1,0],[0,0,1],[0,-1,0])});}
 for(const p of parts)acrylic(p);
 return parts;
}
