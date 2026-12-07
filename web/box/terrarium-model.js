/* LZ Box · Terrario de acrílico con puerta deslizable (araña, insecto).
   Cuerpo con uniones interiores (pestañas en ranuras cerradas, internalBox). El frente es un marco con ventana;
   detrás corre una puerta en un canal formado por el marco (adelante) y dos rieles (atrás). La puerta descansa
   sobre un tope fijo (parte de abajo, retiene el sustrato) y sube por una ranura de la tapa. Seguro: pasador
   cuadrado que atraviesa marco y puerta. Ventilación solo con agujeros de 1–1.5 mm. */
import {frame,materialWeb,circle,rect} from './models.js?v=3.5';
import {internalBox} from './internal-joints.js?v=3.5';

const num=(v,d)=>Number.isFinite(+v)&&v!==''&&v!==null?+v:d;
export function terrariumSpec(s){
 const t=+s.thickness,W=+s.width,D=+s.depth,H=+s.height,m=materialWeb(s,t),fit=+s.clearance,B=m+fit/2;
 const c=Math.max(.25,fit/2+.15),rail=Math.max(10,m+4),dam=num(s.terrDam,40),hole=num(s.ventHole,1.2),pitch=num(s.ventPitch,4.5),lift=num(s.terrLift,14),lock=s.terrLock!==false;
 const yDoor=t+c,yRail=2*t+2*c,yTop=yRail,zFloor=B+t,zTopUnder=H-B-t,zDam=zFloor+dam;
 const pin=t+fit,zPin=zTopUnder-m-pin/2,winTop=Math.min(zTopUnder-m,zPin-pin/2-m),winBot=zDam+3;
 return {t,W,D,H,m,fit,B,c,rail,dam,hole,pitch,lift,lock,yDoor,yRail,yTop,zFloor,zTopUnder,zDam,pin,zPin,winTop,winBot,x0:B+t,x1:W-B-t};
}
export function validateTerrarium(s){
 const e=[];for(const k of['terrDam','ventHole','ventPitch','terrLift'])if(!Number.isFinite(+s[k])||s[k]===''||s[k]===null){e.push('Ingresa las medidas del terrario.');return e;}
 const q=terrariumSpec(s);
 if(s.measure==='inner')e.push('El terrario se mide por fuera.');
 if(q.W<60||q.D<60||q.H<80)e.push('El terrario debe medir al menos 60 × 60 × 80 mm.');
 if(q.dam<10||q.winTop-q.winBot<25)e.push('La parte fija de abajo debe medir al menos 10 mm y dejar 25 mm de ventana para la puerta.');
 if(q.hole<.8||q.hole>2)e.push('Los agujeros de ventilación deben medir de 0.8 a 2 mm.');
 if(q.pitch<q.hole+2||q.pitch>15)e.push(`La separación de los agujeros debe ser de ${(q.hole+2).toFixed(1)} a 15 mm.`);
 if(q.lift<8||q.lift>40)e.push('La puerta debe sobresalir de 8 a 40 mm arriba para agarrarla.');
 if(q.x1-q.x0-2*q.rail<20)e.push('Aumenta el ancho: la ventana de la puerta queda muy angosta.');
 if(q.D-q.yRail-q.t<30)e.push('Aumenta el fondo del terrario.');
 return e;
}
const sq=(x,y,w,h)=>rect(w,h).map(([u,v])=>[x+u,y+v]);
function grid(x0,y0,x1,y1,d,p){const out=[],nx=Math.floor((x1-x0)/p),ny=Math.floor((y1-y0)/p);if(nx<0||ny<0)return out;const ox=x0+((x1-x0)-nx*p)/2,oy=y0+((y1-y0)-ny*p)/2;for(let i=0;i<=nx;i++)for(let j=0;j<=ny;j++)out.push(circle(ox+i*p,oy+j*p,d/2,12));return out;}

export function buildTerrarium(s,union){
 const q=terrariumSpec(s),{t,W,D,H,m,fit,B,c,rail,yDoor,yRail,yTop,zFloor,zTopUnder,zDam,x0,x1,hole,pitch}=q;
 const parts=internalBox(s,{W,D,H,t},false,union),by=id=>parts.find(p=>p.id===id),acrylic=p=>(p.material='acrylic',p);
 const front=by('front'),back=by('back'),left=by('left'),right=by('right'),bottom=by('bottom');
 front.name='Frente · marco con ventana';back.name='Fondo';
 /* Ventana del marco: la puerta queda detrás, traslapando el riel de cada lado. */
 front.holes.push(sq(x0+rail,q.winBot,x1-x0-2*rail,q.winTop-q.winBot));
 /* Tapa: empieza detrás de la puerta (la ranura es el paso de la puerta) y se une a laterales y fondo. */
 const span=W-2*B,ys=[],L=D-t-yTop-2*(m+fit);{let n=Math.max(1,Math.round(L/(+s.finger||15)));if(n%2===0)n++;for(let k=0;k<n;k+=2)ys.push([yTop+m+fit+k*L/n,yTop+m+fit+(k+1)*L/n]);}
 const xs=[],Lx=span-2*t-2*(m+fit);{let n=Math.max(1,Math.round(Lx/(+s.finger||15)));if(n%2===0)n++;for(let k=0;k<n;k+=2)xs.push([t+m+fit+k*Lx/n,t+m+fit+(k+1)*Lx/n]);}
 const tr=[[t,yTop,span-t,D-t]];for(const[a,b]of ys)tr.push([0,a,t,b],[span-t,a,span,b]);for(const[a,b]of xs)tr.push([a,D-t,b,D]);
 for(const w of[left,right]){for(const[a,b]of ys){w.holes.push(sq(a-fit/2,zTopUnder-fit/2,b-a+fit,t+fit));w.jointHoles.push(w.holes.length-1);}}
 for(const[a,b]of xs){back.holes.push(sq(B+a-fit/2,zTopUnder-fit/2,b-a+fit,t+fit));back.jointHoles.push(back.holes.length-1);}
 const top={id:'top',name:'Tapa · pestañas interiores y ventilación',w:span,h:D,p:union(tr),holes:[],jointHoles:[],jointMode:'internal',frame:frame([B,0,zTopUnder],[1,0,0],[0,1,0],[0,0,1],[0,0,1])};
 parts.push(top);
 /* Ventilación: zona alta y zona baja (sobre el sustrato) en ambos laterales, y la tapa. */
 const vy0=yRail+t+m,vy1=D-t-m,rows=Math.max(2,Math.round(+s.ventRows||3));
 for(const w of[left,right])w.holes.push(...grid(vy0,zDam+m,vy1,zDam+m+(rows-1)*pitch,hole,pitch),...grid(vy0,zTopUnder-m-(rows-1)*pitch,vy1,zTopUnder-m,hole,pitch));
 top.holes.push(...grid(2*t+m,yTop+m+3,span-2*t-m,D-t-m-3,hole,pitch));
 /* Parte fija de abajo en el plano de la puerta: queda atrapada entre marco (adelante), rieles (atrás), base y puerta. */
 const dw=x1-x0-2*c;
 parts.push({id:'terr-dam',name:'Parte fija de abajo · tope de la puerta',w:dw,h:zDam-zFloor,p:rect(dw,zDam-zFloor),holes:[],jointHoles:[],connections:['front','bottom'],frame:frame([x0+c,yDoor+t,zFloor],[1,0,0],[0,0,1],[0,-1,0],[0,0,-1])});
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
