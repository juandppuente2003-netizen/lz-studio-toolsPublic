import {DISENOS} from './disenos-data.js?v=1';
const $=id=>document.getElementById(id),el=(t,c,x)=>{const n=document.createElement(t);if(c)n.className=c;if(x!==undefined)n.textContent=x;return n;};
const start=location.hash.slice(1);let kind=['laser','dtf'].includes(start)?start:'todos';
const cards=DISENOS.map(d=>{const c=el('article','lzp-design'),pic=el('div','lzp-pic'+(d.art?' art':'')),i=el('img');i.src=d.art||d.img;i.alt=d.name;i.loading='lazy';pic.append(i);const b=el('div','lzp-body');b.append(el('h2','',d.name),el('p','',d.desc));const l=el('div','lzp-files');for(const[name,href]of d.files){const a=el('a','lzp-btn',name);a.href=href;if(!href.includes('.html'))a.download='';l.append(a);}b.append(l);c.append(pic,b);return{d,c};});
$('list').append(...cards.map(x=>x.c));
function draw(){let n=0;for(const x of cards){x.c.hidden=kind!=='todos'&&!x.d.for.includes(kind);if(!x.c.hidden)n++;}$('count').textContent=`${n} ${n===1?'diseño':'diseños'}`;for(const b of $('cats').children)b.setAttribute('aria-pressed',String(b.dataset.k===kind));}
for(const b of $('cats').children)b.onclick=()=>{kind=b.dataset.k;history.replaceState(null,'',kind==='todos'?location.pathname:'#'+kind);draw();};draw();
