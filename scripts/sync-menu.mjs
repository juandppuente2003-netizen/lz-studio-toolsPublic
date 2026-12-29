// Escribe el menú único y las pestañas de familia en todas las páginas a partir de web/site-menu.js.
import {readFile,writeFile,readdir} from 'node:fs/promises';
import './pages.mjs';
import {renderMenuHTML,renderFamilyTabs,renderNav,THEME_BUTTON} from '../web/site-menu.js';
const dir=new URL('../web/',import.meta.url);
let changed=0;
for(const name of await readdir(dir)){
 if(!name.endsWith('.html'))continue;
 const file=new URL(name,dir);let html=await readFile(file,'utf8');const before=html;
 html=html.replace(/(<nav class="lz-mainnav"[^>]*>)[\s\S]*?<\/nav>/,(_,a)=>a+renderNav(name)+'</nav>');
 if(name!=='nest.html'&&!html.includes('data-lz-theme-toggle'))html=html.replace(/<a class="lz-help"/,THEME_BUTTON+'<a class="lz-help"');
 const start=html.indexOf('<nav id="moduleMenu"');
 if(start<0){if(html!==before){await writeFile(file,html);changed++;}continue;}
 const open=html.indexOf('>',start)+1,end=html.indexOf('</nav>',open);
 if(open<=0||end<0)throw new Error('Menú sin cerrar en '+name);
 html=html.slice(0,start)+'<nav id="moduleMenu" class="module-menu" aria-label="Módulos de LZ Studio Tools" data-grouped="true" hidden>'+renderMenuHTML(name)+html.slice(end);
 // pestañas de la familia, junto al nombre de la herramienta en la barra superior
 html=html.replace(/<!--lz-family-tabs-->[\s\S]*?<!--\/lz-family-tabs-->/,'');
 const tabs=renderFamilyTabs(name);
 if(tabs){const m=html.match(/<div class="lz-tool-context">[\s\S]*?<\/div>/);if(!m)throw new Error('Sin barra superior en '+name);html=html.replace(m[0],m[0]+'<!--lz-family-tabs-->'+tabs+'<!--/lz-family-tabs-->');}
 if(html!==before){await writeFile(file,html);changed++;}
}
{const file=new URL('box/index.html',dir);let html=await readFile(file,'utf8');const before=html;html=html.replace(/(<nav class="lz-mainnav"[^>]*>)[\s\S]*?<\/nav>/,(_,a)=>a+renderNav('box/index.html').replace(/<a( class="active")?/g,(_,on)=>'<a class="lz-nav-link'+(on?' active':'')+'"').replace(/href="box\/index\.html"/,'href="index.html"').replace(/href="(?!index\.html"><span>LZ Box)/g,'href="../')+'</nav>');if(html!==before){await writeFile(file,html);changed++;}}
console.log(`Menú único sincronizado (${changed} páginas actualizadas).`);
