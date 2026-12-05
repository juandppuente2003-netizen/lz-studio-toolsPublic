/* LZ Box · Caja para termo: caja con tapa abatible (pivotes integrados) y una plaquita interior
   con el hueco del termo acostado. La caja se calcula sola a partir de las medidas del termo:
   largo, diámetro de la boca y diámetro de la base. La plaquita queda a la altura elegida
   (porcentaje del diámetro) y se sujeta con una pestaña en cada pared. El hueco sigue la
   silueta del termo a esa altura, más la holgura. */
import {frame,materialWeb,hingeSpec,fullLidSpec,buildHinged} from './models.js?v=3.5';

const num=(v,d)=>Number.isFinite(+v)&&v!==''&&v!==null?+v:d;
export function thermosSpec(s){
 const t=+s.thickness,m=materialWeb(s,t),fit=+s.clearance,L=num(s.thermosLength,175),dTop=num(s.thermosTop,88),dBot=num(s.thermosBottom,72),gap=num(s.thermosGap,12),level=num(s.thermosLevel,35),play=num(s.thermosFit,1.5),slack=num(s.thermosSlack,.6);
 const dMax=Math.max(dTop,dBot),top=Math.max(4,gap/2),hs=hingeSpec(s,{D:1000,H:1000,t});
 const W=L+2*play+2*gap+2*t,D=dMax+2*play+2*gap+2*t,H=t+dMax+play+top+hs.holeRadius+1.75*t;
 const zTop=t+level/100*dMax,zp=zTop-t;
 /* Ancho del termo acostado a la altura de la plaquita (cuerda del círculo), el mayor dentro del espesor. */
 const chord=d=>{const h0=zp-t,h1=zTop-t,h=h0<=d/2&&h1>=d/2?d/2:(h1<d/2?h1:h0);return h<=0||h>=d?0:2*Math.sqrt(h*(d-h));};
 const wTop=chord(dTop)+2*play,wBot=chord(dBot)+2*play,holeL=L+2*play;
 return {slack,t,m,fit,L,dTop,dBot,dMax,gap,level,play,top,W,D,H,zp,zTop,wTop,wBot,holeL};
}
export function thermosDims(s){const q=thermosSpec(s);return{W:q.W,D:q.D,H:q.H,t:q.t};}
export function thermosInner(s){const q=thermosSpec(s),seat=hingeSpec(s,{D:q.D,H:q.H,t:q.t}).seatZ;return{w:q.W-2*q.t,d:q.D-2*q.t,h:seat-q.t};}

export function validateThermos(s){
 const e=[],ok=k=>Number.isFinite(+s[k])&&s[k]!==''&&s[k]!==null;
 for(const k of['thermosLength','thermosTop','thermosBottom','thermosGap','thermosLevel','thermosFit','thermosSlack'])if(!ok(k)){e.push('Ingresa las medidas del termo.');return e;}
 const q=thermosSpec(s);
 if(s.measure==='inner')e.push('La caja para termo se calcula sola con las medidas del termo.');
 if(q.L<60||q.L>450)e.push('El largo del termo debe estar entre 60 y 450 mm.');
 if(Math.min(q.dTop,q.dBot)<30||q.dMax>160)e.push('Los diámetros del termo deben estar entre 30 y 160 mm.');
 if(q.gap<q.m+q.fit||q.gap>60)e.push(`El espacio alrededor del termo debe ser de ${Math.ceil(q.m+q.fit)} a 60 mm (deja material para la plaquita).`);
 if(q.level<15||q.level>50)e.push('La altura de la plaquita debe estar entre 15% y 50% del diámetro.');
 if(q.play<0||q.play>5)e.push('La holgura del hueco debe estar entre 0 y 5 mm.');
 if(q.zp<2*q.t)e.push('Sube la plaquita: necesita quedar separada del piso.');
 if(!(q.slack>=0&&q.slack<=2))e.push('La holgura de la plaquita debe estar entre 0 y 2 mm.');
 if(Math.min(q.D-q.wTop,q.D-q.wBot)/2-q.t<q.m+q.t+1)e.push(`Aumenta el espacio alrededor del termo: las costillas que sostienen la plaquita necesitan ${Math.ceil(q.m+q.t+1)} mm junto a la pared.`);
 const seat=hingeSpec(s,{D:q.D,H:q.H,t:q.t}).seatZ,notch=Math.min(12,q.W*.09,seat*.14);
 if(q.zTop+q.m>seat-notch)e.push('La plaquita queda demasiado alta para el frente de la caja.');
 return e;
}

export function buildThermos(s,box,panel,union){
 const q=thermosSpec(s),{t,m,fit,W,D,zp,wTop,wBot,holeL}=q,parts=buildHinged(s,{W,D,H:q.H,t},box,panel,union,{fullLid:s.thermosLid!=='header'});
 const by=id=>parts.find(p=>p.id===id),xc=W/2,yc=D/2,bottom=by('bottom');
 /* Plaquita suelta: entra por arriba con la caja ya armada y se apoya sobre dos costillas paradas en la base.
    Sin pestañas en las paredes, el grosor real del MDF ya no la atora; la holgura perimetral absorbe la variación. */
 const sf=Math.max(+s.clearance||0,.3),e=t+q.slack,rects=[[e,e,W-e,D-e]];
 const ribX0=t+q.slack,ribX1=W-t-q.slack,ribL=ribX1-ribX0,tabW=Math.min(30,Math.max(2*m,ribL*.15)),ribH=zp-t;
 for(const [id,y0,name] of[['thermos-rib-front',t+m,'Costilla frontal · apoyo de plaquita'],['thermos-rib-back',D-t-m-t,'Costilla trasera · apoyo de plaquita']]){
  const r=[[ribX0,t,ribX1,zp]];
  for(const f of[.25,.75]){const xm=ribX0+ribL*f;r.push([xm-tabW/2,0,xm+tabW/2,t]);bottom.holes=[...(bottom.holes||[]),[[xm-tabW/2-sf/2,y0-sf/2],[xm+tabW/2+sf/2,y0-sf/2],[xm+tabW/2+sf/2,y0+t+sf/2],[xm-tabW/2-sf/2,y0+t+sf/2]]];bottom.jointHoles=[...(bottom.jointHoles||[]),bottom.holes.length-1];}
  parts.push({id,name,w:W,h:zp,p:union(r),holes:[],jointHoles:[],connections:['bottom'],frame:frame([0,y0+t,0],[1,0,0],[0,0,1],[0,-1,0],[0,0,1])});
 }
 /* Hueco: boca del termo a la derecha, base a la izquierda. */
 const x0=xc-holeL/2,x1=xc+holeL/2,c=Math.min(3,wBot/4);
 const hole=[[x0+c,yc-wBot/2],[x1-c,yc-wTop/2],[x1,yc-wTop/2+c],[x1,yc+wTop/2-c],[x1-c,yc+wTop/2],[x0+c,yc+wBot/2],[x0,yc+wBot/2-c],[x0,yc-wBot/2+c]];
 parts.push({id:'thermos-insert',name:'Plaquita con hueco del termo',w:W,h:D,p:union(rects),holes:[hole],jointHoles:[],connections:['thermos-rib-front','thermos-rib-back'],
  product:{x0:x0+q.play,x1:x1-q.play,y:yc,rBot:q.dBot/2,rTop:q.dTop/2,floorW:t-zp},
  frame:frame([0,0,zp],[1,0,0],[0,1,0],[0,0,1],[0,0,1])});
 return parts;
}
