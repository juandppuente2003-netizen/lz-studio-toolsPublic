// Pasa las hojas de estilo a blanco y negro con dos temas. Se corre UNA vez sobre colores originales: node scripts/mono-css.mjs archivo.css …
// Cada color queda como light-dark(claro, oscuro): el tema lo decide color-scheme en <html> (web/lz-mono.css).
// Solo conservan color los avisos (rojo = peligro, ámbar = cuidado, verde = listo).
import {readFileSync,writeFileSync} from 'node:fs';
const hex=n=>Math.round(Math.max(0,Math.min(255,n))).toString(16).padStart(2,'0');
function parse(c){c=c.toLowerCase();if(c[0]==='#'){let h=c.slice(1);if(h.length<5)h=[...h].map(x=>x+x).join('');return[0,2,4].map(i=>parseInt(h.slice(i,i+2),16)).concat(h.length===8?parseInt(h.slice(6),16)/255:1);}
 const v=c.replace(/^rgba?\(|\)$/g,'').split(/[\s,/]+/).filter(Boolean);if(v.length<3||v.some(x=>/[a-z(]/.test(x)))return null;return[+v[0],+v[1],+v[2],v[3]===undefined?1:v[3].endsWith('%')?parseFloat(v[3])/100:+v[3]];}
const out=(r,g,b,a)=>`#${hex(r)}${hex(g)}${hex(b)}${a<.999?hex(a*255):''}`;
function hsl([r,g,b]){r/=255;g/=255;b/=255;const M=Math.max(r,g,b),m=Math.min(r,g,b),d=M-m,l=(M+m)/2;let h=0;if(d){h=M===r?((g-b)/d+6)%6:M===g?(b-r)/d+2:(r-g)/d+4;h*=60;}return[h,d?d/(1-Math.abs(2*l-1)):0,l,d];}
function convert(text,shadow,single){const c=parse(text);if(!c)return text;const[r,g,b,a]=c,[h,s,l,d]=hsl(c);
 const semantic=d>.3&&(h<50||h>345||(h>=95&&h<=160));
 if(semantic){const k=Math.min(1,.4/Math.max(l,.01));return single?text:`light-dark(${out(r*k,g*k,b*k,a)},${out(r,g,b,a)})`;}
 let v=.2126*r+.7152*g+.0722*b;if(d>.45&&l>.35)v=Math.max(v,250);else if(d>.3&&l>.3)v=Math.max(v,205); // acentos → blanco
 if(single)return out(v,v,v,a);
 if(shadow&&v<40)return `light-dark(${out(0,0,0,a*.28)},${out(v,v,v,a)})`;
 const i=v<=8?255:255-(v-8)*(247/247);return `light-dark(${out(i,i,i,a)},${out(v,v,v,a)})`;}
export function mono(css,single=false){
 return css.replace(/\/\*[\s\S]*?\*\/|url\([^)]*\)|([\w-]+)\s*:\s*([^;{}]*)/g,(all,prop,value)=>{if(!prop||!value)return all;if(/^(color-scheme)$/.test(prop))return single?all:'';const sh=/shadow|filter/.test(prop);
  const done=value.replace(/url\([^)]*\)|#[0-9a-fA-F]{3,8}\b|rgba?\([^()]*\)|\b(white|black)\b/g,m=>m.startsWith('url')?m:convert(m==='white'?'#fff':m==='black'?'#000':m,sh,single));return all.slice(0,all.length-value.length)+done;});
}
if(process.argv[1]?.endsWith('mono-css.mjs')){const single=process.argv.includes('--solo-gris');for(const f of process.argv.slice(2).filter(x=>!x.startsWith('--'))){const s=readFileSync(f,'utf8');if(s.includes('light-dark('))throw Error(f+' ya está convertido');writeFileSync(f,mono(s,single));}}
