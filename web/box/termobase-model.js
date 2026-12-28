/* LZ Box · Base para termo (láser de fibra): adapta termo-base.js (la misma geometría de LZ Nest) a las piezas de Box.
   Mundo de Box: x = largo del termo, y = ancho, z = altura, con la esquina de la placa en 0,0,0. */
import {frame,slotFit} from './models.js?v=3.5';
import {designBase} from './termo-base.js?v=2';
export const termoBaseTypes={yeti20:{tbMark:'A',tbMouth:88.9,tbMid:83,tbBase:69.9,tbLength:168},yeti30:{tbMark:'B',tbMouth:101.6,tbMid:86,tbBase:69.9,tbLength:198},skinny20:{tbMark:'C',tbMouth:75,tbMid:75,tbBase:75,tbLength:210}};
export const TB_FIELDS=['tbMouth','tbMid','tbBase','tbLength'],TB_MOUNTS=['none','slots','grid','four'],TB_STYLES=['compact','full'],TB_TOPS={compact:118,full:128};
export const termoBaseType=s=>Object.keys(termoBaseTypes).find(k=>TB_FIELDS.every(f=>Math.abs(+s[f]-termoBaseTypes[k][f])<1e-6))||'custom';
const LIMITS=[['tbMouth',40,160,'El diámetro de la boca'],['tbMid',40,160,'El diámetro de la mitad'],['tbBase',40,160,'El diámetro del fondo'],['tbLength',110,330,'El largo del termo'],['tbTop',90,220,'La altura del lomo'],['tbPad',0,4,'La tira antiderrapante'],['tbScrew',3,10,'El tornillo'],['tbPitchX',8,200,'La distancia entre agujeros a lo largo'],['tbPitchY',8,200,'La distancia entre agujeros a lo ancho'],['tbDx',20,500,'La distancia a lo largo'],['tbDy',20,500,'La distancia a lo ancho']];
let last={};
export function termoBase(s){
 const type=termoBaseType(s),size={mouth:+s.tbMouth,mid:+s.tbMid,base:+s.tbBase,length:+s.tbLength},o={style:s.tbStyle==='compact'?'compact':'full',t:+s.thickness,fit:Math.max(+s.clearance||0,.15),slotFit:slotFit(s),pad:+s.tbPad,top:+s.tbTop,mount:s.tbMount,screw:+s.tbScrew,pitchX:+s.tbPitchX,pitchY:+s.tbPitchY,dx:+s.tbDx,dy:+s.tbDy,mark:termoBaseTypes[type]?.tbMark||'D'};
 const key=JSON.stringify([size,o]);if(last.key!==key)last={key,d:designBase(size,o)};return last.d;
}
function limits(s){const e=[];for(const[k,a,b,n]of LIMITS)if(!Number.isFinite(+s[k])||s[k]===''||s[k]===null||+s[k]<a||+s[k]>b)e.push(`${n} debe estar entre ${a} y ${b} mm.`);if(!(+s.thickness>=2&&+s.thickness<=10))e.push('La base para termo usa material de 2 a 10 mm.');return e;}
export function validateTermoBase(s){const e=limits(s);if(e.length)return e;try{return termoBase(s).errors;}catch{return['Revisa las medidas del termo: no se pudo formar la base.'];}}
export function termoBaseDims(s){const t=+s.thickness;if(limits(s).length)return{W:200,D:170,H:100,t};try{const d=termoBase(s);return{W:d.info.base[0],D:d.info.base[1],H:Math.max(...d.plates.filter(p=>p.step>=2).flatMap(p=>p.rings[0].map(q=>q[1]))),t};}catch{return{W:200,D:170,H:100,t};}}
const area=r=>r.reduce((a,b,i)=>{const c=r[(i+1)%r.length];return a+b[0]*c[1]-c[0]*b[1];},0);
const clean=(r,x,y)=>{const q=r.map(([a,b])=>[a-x,b-y]).filter((v,i,l)=>{const p=l[(i+l.length-1)%l.length];return Math.hypot(v[0]-p[0],v[1]-p[1])>1e-4;});return area(q)<0?q.reverse():q;};
/* Letra y número grabados: cada trazo es una barrita de 0.5 mm. */
const stroke=(a,b,x,y)=>{const L=Math.hypot(b[0]-a[0],b[1]-a[1]),u=(b[0]-a[0])/L*.25,v=(b[1]-a[1])/L*.25;return{outer:[[a[0]-u+v,a[1]-v-u],[b[0]+u+v,b[1]+v-u],[b[0]+u-v,b[1]+v+u],[a[0]-u-v,a[1]-v+u]].map(([p,q])=>[p-x,q-y]),holes:[]};};
export function buildTermoBase(s){
 const d=termoBase(s),t=+s.thickness,[W,D]=d.info.base,ribs=d.plates.filter(p=>p.step===3).map(p=>p.id),rails=['larguero-1','larguero-2'],plate=d.plates.some(p=>p.id==='placa')?['placa']:[];
 return d.plates.map(p=>{
  const X=p.rings[0].map(q=>q[0]),Y=p.rings[0].map(q=>q[1]),x=Math.min(...X),y=Math.min(...Y),o=p.place(x,y,0),ex=p.place(x+1,y,0),ey=p.place(x,y+1,0),ez=p.place(x,y,1),sub=a=>a.map((v,i)=>v-o[i]),holes=p.rings.slice(1).map(r=>clean(r,x,y));
  return{id:p.id,name:p.name,w:Math.max(...X)-x,h:Math.max(...Y)-y,p:clean(p.rings[0],x,y),holes,jointHoles:p.id==='placa'?holes.map((_,i)=>i).slice(d.info.screws):[],material:'acrylic',
   engrave:{areas:p.labels.flatMap(l=>l.slice(1).map((q,i)=>stroke(l[i],q,x,y)))},engraveFace:t,
   connections:p.id==='placa-abajo'?['placa']:p.id==='placa'?[...rails,...ribs]:p.step===2?[...plate,...ribs]:[...(d.info.style==='compact'?[]:plate),...rails],
   frame:frame([o[0]+W/2,o[1]+D/2,o[2]],sub(ex),sub(ey),sub(ez),p.step===0?[0,0,-1]:[0,0,1])};
 });
}
export const termoBasePlan=parts=>{const lower=parts.some(p=>p.id==='placa-abajo'),plate=parts.some(p=>p.id==='placa');return parts.map(p=>[p.id,p.id==='placa-abajo'?[0,0,-1]:[0,0,1],p.id==='placa-abajo'?'Poner la placa lisa en la mesa':p.id==='placa'?(lower?'Pegar encima la placa con ranuras':'Poner la placa en la mesa'):p.id.startsWith('larguero')?(plate?'Meter':'Parar en la mesa')+' el larguero con sus ranuras hacia arriba':'Bajar la '+p.name.toLowerCase()]);};
