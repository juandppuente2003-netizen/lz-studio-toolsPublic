/* LZ Box · Vitrina de acrílico para booster box (Pokémon y similares).
   Cuerpo de 5 piezas (fondo, frente, atrás y laterales) con orillas lisas pegadas o peines.
   La tapa es doble: una placa del tamaño exacto de la caja y, pegada debajo, una "ceja" un poco más chica
   que la boca. La ceja entra en la boca y no deja que la tapa se resbale, pero se levanta sin esfuerzo.
   Las medidas que pone el usuario son las INTERIORES útiles (lo que mide su caja + holgura). */
import {frame,rect,roundedRect} from './models.js?v=3.5';

export const boosterTypes={
  pokemon:{label:'Pokémon booster box (36 sobres)',width:142,depth:80,height:127},
  pokemonEtb:{label:'Pokémon Elite Trainer Box',width:240,depth:72,height:180},
  pokemonHalf:{label:'Pokémon booster box mini (18 sobres)',width:142,depth:42,height:127}
};
/** Holgura de la ceja contra la pared, por lado. */
export const lipGap=s=>Math.max(.25,(+s.clearance||0)+.15);

export function boosterDims(s){const t=+s.thickness,inner=s.measure!=='outer';let W=+s.width,D=+s.depth,H=+s.height;
 // Interiores: + paredes, + fondo, + el espesor que ocupa la ceja dentro de la boca.
 if(inner){W+=2*t;D+=2*t;H+=2*t;}return {W,D,H,t};}
export function boosterInner(s){const {W,D,H,t}=boosterDims(s);return {w:W-2*t,d:D-2*t,h:H-2*t};}
export function validateBooster(s){const e=[],{W,D,H,t}=boosterDims(s);
 if(Math.min(W,D)<10*t)e.push('La vitrina debe medir al menos 10 espesores de ancho y de fondo.');
 if(H<8*t)e.push('Aumenta el alto de la vitrina.');
 if(W-2*t-2*lipGap(s)<4*t||D-2*t-2*lipGap(s)<4*t)e.push('La ceja de la tapa quedaría muy angosta: aumenta ancho o fondo.');
 return e;}

export function buildBooster(s,box,basicFrames){
 const {W,D,H,t}=boosterDims(s),g=lipGap(s),r=Math.min(+s.boosterRadius||0,t*1.5);
 const body=basicFrames(box(W,D,H,false,s),{W,D,H,t});
 const lw=W-2*t-2*g,ld=D-2*t-2*g,travel=Math.max(30,H*.35);
 const lid={id:'top',name:'Tapa · placa exterior',w:W,h:D,p:r>0?roundedRect(0,0,W,D,r):rect(W,D),holes:[],motion:'slide',slideAxis:[0,0,1],slideTravel:travel,connections:[],frame:frame([0,0,H],[1,0,0],[0,1,0],[0,0,1],[0,0,1])};
 const lip={id:'lid-lip',name:'Ceja de la tapa · se pega centrada debajo',w:lw,h:ld,p:roundedRect(0,0,lw,ld,Math.min(2,t)),holes:[],motion:'slide',slideAxis:[0,0,1],slideTravel:travel,connections:[],frame:frame([t+g,t+g,H-t],[1,0,0],[0,1,0],[0,0,1],[0,0,1])};
 return [...body,lid,lip].map(p=>({...p,material:'acrylic'}));
}
