/* LZ Box · Vitrina de acrílico para booster box (Pokémon y similares).
   Cuerpo de 5 piezas (fondo, frente, atrás y laterales) con orillas lisas pegadas o peines.
   La tapa lleva los mismos peines que el cuerpo y no se pega: sus dientes encajan entre los de las paredes,
   así no se resbala, y se levanta derecho para sacar la caja.
   La base va por dentro (pestañas en ranuras cerradas de las cuatro paredes), un poco levantada; las esquinas llevan peines.
   Las medidas que pone el usuario son las INTERIORES útiles (lo que mide su caja + holgura). */
import {insideBaseBox,insideBaseZ} from './inside-base.js?v=1';

export const boosterTypes={
  pokemon:{label:'Pokémon booster box (36 sobres)',width:142,depth:80,height:127},
  pokemonEtb:{label:'Pokémon Elite Trainer Box',width:240,depth:72,height:180},
  pokemonHalf:{label:'Pokémon booster box mini (18 sobres)',width:142,depth:42,height:127}
};

export function boosterDims(s){const t=+s.thickness,inner=s.measure!=='outer';let W=+s.width,D=+s.depth,H=+s.height;
 // Interiores: + paredes, + fondo y tapa.
 if(inner){W+=2*t;D+=2*t;H+=2*t+insideBaseZ(s);}return {W,D,H,t};}
export function boosterInner(s){const {W,D,H,t}=boosterDims(s);return {w:W-2*t,d:D-2*t,h:H-2*t-insideBaseZ(s)};}
export function validateBooster(s){const e=[],{W,D,H,t}=boosterDims(s);
 if(Math.min(W,D)<10*t)e.push('La vitrina debe medir al menos 10 espesores de ancho y de fondo.');
 if(H<8*t)e.push('Aumenta el alto de la vitrina.');
 return e;}

export function buildBooster(s,box,basicFrames,panel,union){
 // Caja cerrada con peines en las 12 orillas. La tapa NO se pega: sus dientes entran entre los de las paredes,
 // así no se resbala para ningún lado y se levanta derecho para sacar la caja.
 const {W,D,H,t}=boosterDims(s),travel=Math.max(30,H*.35);
 return basicFrames(insideBaseBox(W,D,H,true,s,panel,union),{W,D,H,t}).map(p=>({...p,material:'acrylic',...(p.id==='top'?{name:'Tapa · con peines, sin pegar',motion:'slide',slideAxis:[0,0,1],slideTravel:travel}:{})}));
}
