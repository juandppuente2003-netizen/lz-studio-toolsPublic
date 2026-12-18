/* LZ Box · Caja para termo, botella u objeto: caja con tapa abatible (pivotes integrados) y una plaquita
   interior suelta sobre dos costillas, con el hueco del objeto acostado. La caja se calcula sola o a la medida
   del usuario. El hueco sigue la silueta del objeto a la altura de la plaquita (en mm, o automática) más la holgura. */
import {frame,materialWeb,hingeSpec,fullLidSpec,buildHinged} from './models.js?v=3.5';

const num=(v,d)=>Number.isFinite(+v)&&v!==''&&v!==null?+v:d;
/* Perfil del objeto acostado: estaciones [x, diámetro, altura del centro sobre el piso].
   Termo: cada extremo apoya en el piso (eje inclinado si es cónico). Botella: apoya en el cuerpo, el cuello queda al centro.
   Objeto rectangular: caja de ancho × alto. */
export function objectProfile(s){
 const shape=['bottle','rect'].includes(s.thermosShape)?s.thermosShape:'tumbler',L=num(s.thermosLength,175);
 if(shape==='bottle'){const Db=num(s.bottleBody,70),Dn=Math.min(Db,num(s.bottleNeck,28)),Ln=Math.min(L*.6,num(s.bottleNeckLength,70)),sh=Math.min(L-Ln-1,Math.max(0,(Db-Dn)*.9));
  return{shape,L,hMax:Db,wMax:Db,stations:[[0,Db,Db/2],[L-Ln-sh,Db,Db/2],[L-Ln,Dn,Db/2],[L,Dn,Db/2]]};}
 if(shape==='rect'){const w=num(s.objWidth,80),h=num(s.objHeight,60);return{shape,L,hMax:h,wMax:w,objW:w,objH:h,stations:[[0,w,h/2],[L,w,h/2]]};}
 const dTop=num(s.thermosTop,89),dBot=num(s.thermosBottom,70);return{shape,L,hMax:Math.max(dTop,dBot),wMax:Math.max(dTop,dBot),dTop,dBot,stations:[[0,dBot,dBot/2],[L,dTop,dTop/2]]};
}
export function thermosSpec(s){
 const t=+s.thickness,m=materialWeb(s,t),fit=+s.clearance,gap=num(s.thermosGap,12),level=num(s.thermosLevel,35),play=num(s.thermosFit,1.5),slack=num(s.thermosSlack,.6);
 const o=objectProfile(s),{L,hMax,wMax}=o,top=Math.max(4,gap/2),hs=hingeSpec(s,{D:1000,H:1000,t}),custom=s.thermosBoxMode==='custom';
 const autoW=L+2*play+2*gap+2*t,autoD=wMax+2*play+2*gap+2*t,autoH=t+hMax+play+top+hs.holeRadius+1.75*t;
 const W=custom?num(s.width,autoW):autoW,D=custom?num(s.depth,autoD):autoD,H=custom?num(s.height,autoH):autoH;
 const plateZ=num(s.thermosPlateZ,null),zTop=t+(plateZ!==null&&plateZ>0?plateZ:level/100*hMax),zp=zTop-t;
 /* Ancho del objeto a la altura de la plaquita: la mayor cuerda dentro del espesor de la plaquita. */
 const h0=zp-t,h1=zTop-t,width=(d,cz)=>{if(o.shape==='rect')return h0<o.objH?d:0;const r=d/2,h=h0<=cz&&h1>=cz?cz:(h1<cz?h1:h0),q=r*r-(h-cz)**2;return q>0?2*Math.sqrt(q):0;};
 const holeL=L+2*play,widths=o.stations.map(([x,d,cz])=>[x,width(d,cz)>0?width(d,cz)+2*play:0]),holeW=Math.max(...widths.map(v=>v[1]));
 const dTop=o.dTop??wMax,dBot=o.dBot??wMax,wTop=widths.at(-1)[1],wBot=widths[0][1];
 return {slack,t,m,fit,L,dTop,dBot,dMax:hMax,hMax,wMax,gap,level,play,top,W,D,H,zp,zTop,wTop,wBot,holeL,holeW,widths,custom,object:o,autoW,autoD,autoH,plateZ:zTop-t};
}
export function thermosDims(s){const q=thermosSpec(s);return{W:q.W,D:q.D,H:q.H,t:q.t};}
export function thermosInner(s){const q=thermosSpec(s),seat=hingeSpec(s,{D:q.D,H:q.H,t:q.t}).seatZ;return{w:q.W-2*q.t,d:q.D-2*q.t,h:seat-q.t};}

export function validateThermos(s){
 const e=[],ok=k=>Number.isFinite(+s[k])&&s[k]!==''&&s[k]!==null,shape=['bottle','rect'].includes(s.thermosShape)?s.thermosShape:'tumbler';
 const keys=['thermosLength','thermosGap','thermosFit','thermosSlack',...(shape==='tumbler'?['thermosTop','thermosBottom']:shape==='bottle'?['bottleBody','bottleNeck','bottleNeckLength']:['objWidth','objHeight'])];
 for(const k of keys)if(!ok(k)){e.push('Ingresa todas las medidas del objeto.');return e;}
 if(s.thermosPlateZ!==''&&s.thermosPlateZ!==null&&s.thermosPlateZ!==undefined&&!(+s.thermosPlateZ>=0))e.push('La altura de la plaquita debe ser un número en mm.');
 const q=thermosSpec(s),o=q.object,obj=shape==='tumbler'?'del termo':shape==='bottle'?'de la botella':'del objeto';
 if(s.measure==='inner')e.push('Esta caja se mide por fuera.');
 if(q.L<40||q.L>450)e.push(`El largo ${obj} debe estar entre 40 y 450 mm.`);
 if(shape==='tumbler'&&(Math.min(q.dTop,q.dBot)<20||q.wMax>160))e.push('Los diámetros del termo deben estar entre 20 y 160 mm.');
 if(shape==='bottle'&&(+s.bottleBody<20||+s.bottleBody>160||+s.bottleNeck<8||+s.bottleNeck>+s.bottleBody||+s.bottleNeckLength<5))e.push('Revisa la botella: cuerpo de 20 a 160 mm y cuello más delgado que el cuerpo.');
 if(shape==='rect'&&(o.objW<10||o.objW>250||o.objH<10||o.objH>200))e.push('El objeto debe medir de 10 a 250 mm de ancho y de 10 a 200 mm de alto.');
 if(!q.custom&&(q.gap<q.m+q.fit||q.gap>60))e.push(`El espacio alrededor debe ser de ${Math.ceil(q.m+q.fit)} a 60 mm (deja material para la plaquita).`);
 if(q.play<0||q.play>5)e.push('La holgura del hueco debe estar entre 0 y 5 mm.');
 if(q.zp<2*q.t)e.push('Sube la plaquita: necesita quedar al menos un espesor separada del piso.');
 if(q.zTop-q.t>=q.hMax)e.push(`La plaquita queda más alta que ${obj} (${q.hMax} mm): bájala.`);
 if(!(q.holeW>0))e.push('A esa altura la plaquita no toca el objeto: cambia la altura de la plaquita.');
 if(!(q.slack>=0&&q.slack<=2))e.push('La holgura de la plaquita debe estar entre 0 y 2 mm.');
 const need=n=>Math.ceil(n*10)/10;
 if(q.custom){
  if(q.W<q.holeL+2*(q.t+q.slack+q.m))e.push(`La caja necesita al menos ${need(q.holeL+2*(q.t+q.slack+q.m))} mm de ancho para este objeto.`);
  if((q.D-q.holeW)/2-q.t<q.m+q.t+1)e.push(`La caja necesita al menos ${need(q.holeW+2*(2*q.t+q.m+1))} mm de fondo para el hueco y las costillas.`);
 }else if((q.D-q.holeW)/2-q.t<q.m+q.t+1)e.push(`Aumenta el espacio alrededor: las costillas que sostienen la plaquita necesitan ${Math.ceil(q.m+q.t+1)} mm junto a la pared.`);
 const seat=hingeSpec(s,{D:q.D,H:q.H,t:q.t}).seatZ,notch=Math.min(12,q.W*.09,seat*.14);
 if(seat-q.t<q.hMax+q.play)e.push(`La caja necesita al menos ${need(q.hMax+q.play+q.t+hingeSpec(s,{D:q.D,H:q.H,t:q.t}).holeRadius+1.75*q.t)} mm de alto para que cierre la tapa.`);
 if(q.zTop+q.m>seat-notch)e.push('La plaquita queda demasiado alta para el frente de la caja.');
 return e;
}

export function buildThermos(s,box,panel,union){
 const q=thermosSpec(s),{t,m,fit,W,D,zp,holeL}=q,parts=buildHinged(s,{W,D,H:q.H,t},box,panel,union,{fullLid:s.thermosLid!=='header'});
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
 /* Hueco: silueta del objeto a la altura de la plaquita (base del termo a la izquierda, boca o cuello a la derecha). */
 const x0=xc-holeL/2,ws=q.widths.map(([x,w])=>[x0+q.play+x,Math.max(w,0)]);ws[0][0]=x0;ws.at(-1)[0]=x0+holeL;
 const pts=ws.filter(([,w])=>w>0),c=Math.min(3,Math.min(...pts.map(v=>v[1]))/4),lo=pts.map(([x,w])=>[x,yc-w/2]),hi=pts.map(([x,w])=>[x,yc+w/2]).reverse();
 const a=lo[0],b=lo.at(-1),hole=[[a[0]+c,a[1]],...lo.slice(1,-1),[b[0]-c,b[1]],[b[0],b[1]+c],[b[0],2*yc-b[1]-c],[b[0]-c,2*yc-b[1]],...hi.slice(1,-1),[a[0]+c,2*yc-a[1]],[a[0],2*yc-a[1]-c],[a[0],a[1]+c]];
 parts.push({id:'thermos-insert',name:q.object.shape==='tumbler'?'Plaquita con hueco del termo':q.object.shape==='bottle'?'Plaquita con hueco de la botella':'Plaquita con hueco del objeto',w:W,h:D,p:union(rects),holes:[hole],jointHoles:[],connections:['thermos-rib-front','thermos-rib-back'],
  product:q.object.shape==='tumbler'?{x0:x0+q.play,x1:x0+q.play+q.L,y:yc,rBot:q.dBot/2,rTop:q.dTop/2,floorW:t-zp}:q.object.shape==='bottle'?{x0:x0+q.play,y:yc,floorW:t-zp,stations:q.object.stations}:{x0:x0+q.play,y:yc,floorW:t-zp,box:[q.L,q.object.objW,q.object.objH]},
  frame:frame([0,0,zp],[1,0,0],[0,1,0],[0,0,1],[0,0,1])});
 return parts;
}
