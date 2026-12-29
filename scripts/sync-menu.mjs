// Escribe el menú único y las pestañas de familia en todas las páginas a partir de web/site-menu.js.
import './pages.mjs';
import {readFile,writeFile,readdir} from 'node:fs/promises';
import {renderMenuHTML,renderFamilyTabs,renderNav} from '../web/site-menu.js';
const dir=new URL('../web/',import.meta.url);
let changed=0;
for(const name of await readdir(dir)){
 if(!name.endsWith('.html'))continue;
 const file=new URL(name,dir);let html=await readFile(file,'utf8');const before=html;
 // Portada, catálogo, cuenta y secciones: barra completa. Las herramientas conservan la suya.
 if(!html.includes('lz-tool-context'))html=html.replace(/(<nav class="lz-mainnav"[^>]*>)[\s\S]*?<\/nav>/,(m,a)=>a+renderNav(name)+'</nav>');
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
console.log(`Menú único sincronizado (${changed} páginas actualizadas).`);
