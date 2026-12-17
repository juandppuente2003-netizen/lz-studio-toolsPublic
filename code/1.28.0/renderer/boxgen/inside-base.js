/* LZ Box · Caja con base por dentro: las esquinas verticales llevan peines normales (por fuera) y la base entra con
   pestañas en ranuras cerradas de las cuatro paredes, levantada un alma del piso (las paredes quedan como zoclo).
   Armado verificado: base en la mesa → laterales (de lado) → fondo y frente (de frente/atrás) → tapa desde arriba.
   Devuelve paneles como baseBox (sin marcos, salvo la base, que va levantada). */
import {frame,materialWeb,rect,slotFit} from './models.js?v=3.5';

export function insideSpans(L,s){const m=materialWeb(s),fit=+s.clearance,margin=m+fit,length=L-2*margin;if(length<m)throw Error('Aumenta la medida: la base por dentro necesita margen y pestañas resistentes.');let n=Math.max(1,Math.round(length/(+s.finger||15)));n=Math.min(n,Math.max(1,Math.floor(length/(m+fit))));if(n%2===0)n--;n=Math.max(n,1);return Array.from({length:(n+1)/2},(_,k)=>[margin+2*k*length/n,margin+(2*k+1)*length/n]);}
export const insideBaseZ=s=>materialWeb(s,+s.thickness)+Math.max(+s.clearance||0,slotFit(s))/2;

export function insideBaseBox(W,D,H,closed,s,panel,union){
 const t=+s.thickness,fit=+s.clearance,zb=insideBaseZ(s),ss={...s,jointMode:'finger'};
 const fb={left:'male',right:'male',bottom:'flat',top:closed?'male':'flat'},sd={left:'female',right:'female',bottom:'flat',top:closed?'male':'flat'},hor={left:'female',right:'female',bottom:'female',top:'female'};
 const sf=slotFit(s),slot=(x,y,w,h)=>rect(w+sf,h+sf).map(([a,b])=>[a+x-sf/2,b+y-sf/2]);
 const xs=insideSpans(W-2*t,s).map(([a,b])=>[a+t,b+t]),ys=insideSpans(D-2*t,s).map(([a,b])=>[a+t,b+t]);
 const front={id:'front',name:'Frente',w:W,h:H,p:panel(W,H,t,fb,true,ss),holes:[],jointHoles:[]},back={id:'back',name:'Fondo',w:W,h:H,p:panel(W,H,t,fb,true,ss),holes:[],jointHoles:[]};
 const left={id:'left',name:'Lateral izquierdo',w:D,h:H,p:panel(D,H,t,sd,false,ss),holes:[],jointHoles:[]},right={id:'right',name:'Lateral derecho',w:D,h:H,p:panel(D,H,t,sd,false,ss),holes:[],jointHoles:[]};
 const r=[[t,t,W-t,D-t]];
 for(const[a,b]of xs){r.push([a,0,b,t],[a,D-t,b,D]);for(const w of[front,back]){w.holes.push(slot(a,zb,b-a,t));w.jointHoles.push(w.holes.length-1);}}
 for(const[a,b]of ys){r.push([0,a,t,b],[W-t,a,W,b]);for(const w of[left,right]){w.holes.push(slot(a,zb,b-a,t));w.jointHoles.push(w.holes.length-1);}}
 const bottom={id:'bottom',name:'Base · pestañas por dentro a las cuatro paredes',w:W,h:D,p:union(r),holes:[],jointHoles:[],frame:frame([0,0,zb],[1,0,0],[0,1,0],[0,0,1],[0,0,-1])};
 const parts=[front,back,left,right,bottom];
 if(closed)parts.push({id:'top',name:'Tapa',w:W,h:D,p:panel(W,D,t,hor,false,ss),holes:[],jointHoles:[]});
 return parts;
}
