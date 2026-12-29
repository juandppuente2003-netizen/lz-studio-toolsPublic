import {PROMPTS,CATS} from './prompts-data.js?v=1';
const $=id=>document.getElementById(id),el=(t,c,x)=>{const n=document.createElement(t);if(c)n.className=c;if(x!==undefined)n.textContent=x;return n;};
const norm=v=>v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();let cat='todos';
const parts=t=>t.split(/(\[[^\]]+\])/).filter(Boolean);
function card(p){const c=el('article','lzp-prompt');c.id=p.id;const head=el('header');head.append(el('h2','',p.title));if(p.foto)head.append(el('span','lzp-need','Adjunta una foto'));c.append(head,el('p','lzp-use',p.use));
 const body=el('div','lzp-text'),fields=[];for(const s of parts(p.text)){if(s[0]==='['){const f=el('span','lzp-field',s.slice(1,-1));f.contentEditable='plaintext-only';if(f.contentEditable!=='plaintext-only')f.contentEditable='true';f.setAttribute('role','textbox');f.setAttribute('aria-label','Cambiar: '+s.slice(1,-1));f.spellcheck=false;f.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();f.blur();}});fields.push(f);body.append(f);}else body.append(s);}
 const foot=el('footer'),b=el('button','lzp-btn solid','Copiar prompt');b.type='button';b.onclick=async()=>{const text=body.textContent;try{await navigator.clipboard.writeText(text);}catch{const a=el('textarea');a.value=text;document.body.append(a);a.select();document.execCommand('copy');a.remove();}b.textContent='Copiado';setTimeout(()=>b.textContent='Copiar prompt',1800);};foot.append(b);
 if(p.cat!=='vender'){const a=el('a','lzp-btn',p.cat==='dtf'?'Después: quitar fondo':'Después: vectorizar');a.href=p.cat==='dtf'?'editor.html?tool=remove':'vectorize.html';foot.append(a);}
 c.append(body,foot);return{p,c,text:norm([p.title,p.use,p.text].join(' '))};}
const all=PROMPTS.map(card);$('list').append(...all.map(x=>x.c));
function draw(){const q=norm($('q').value.trim());let n=0;for(const x of all){const on=(cat==='todos'||x.p.cat===cat)&&q.split(/\s+/).every(w=>x.text.includes(w));x.c.hidden=!on;if(on)n++;}$('count').textContent=n?`${n} prompts`:'Nada con esa búsqueda. Prueba con otra palabra.';}
for(const[k,name]of CATS){const b=el('button','',name);b.type='button';b.setAttribute('aria-pressed',String(k===cat));b.onclick=()=>{cat=k;for(const o of $('cats').children)o.setAttribute('aria-pressed',String(o===b));draw();};$('cats').append(b);}
$('q').oninput=draw;draw();
