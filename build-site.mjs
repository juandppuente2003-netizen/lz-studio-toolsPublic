import {readFile,readdir,mkdir,rm,copyFile,writeFile} from 'node:fs/promises';
import {build} from 'esbuild';
import './build-accounts.mjs';
import './scripts/sync-menu.mjs';
const publicScripts=new Set(['/home.js','/home-landing.js','/lz-neo.js','/site-menu.js','/prompts.js','/prompts-data.js','/disenos.js','/disenos-data.js','/account/account-nav.js','/account/account-page.js',
 // Pairing-only client: no USB credentials, machine API or geometry generator.
 '/box/remote.html','/box/remote-client.js','/box/peer-transport.js','/box/peer-signaling.js']);
// Auth bundles use shared chunks; the app modules themselves remain protected.
const assets={};
async function walk(dir,prefix=''){for(const entry of await readdir(dir,{withFileTypes:true})){const relative=prefix+'/'+entry.name;if(entry.isDirectory())await walk(dir+'/'+entry.name,relative);else{
 const ext=entry.name.split('.').pop();
 if(['html','js','mjs'].includes(ext)){
  const body=await readFile(dir+'/'+entry.name,'utf8');assets[relative]={body,type:ext==='html'?'text/html; charset=utf-8':'text/javascript; charset=utf-8',public:relative==='/index.html'||relative==='/nest.html'||relative==='/dtf.html'||relative==='/laser.html'||relative==='/disenos.html'||relative==='/prompts.html'||relative==='/account.html'||relative==='/auth-config.js'||relative.startsWith('/account/')||publicScripts.has(relative)};
 }else{await mkdir('dist/client'+prefix,{recursive:true});await copyFile(dir+'/'+entry.name,'dist/client'+relative);}
}}}
await rm('dist',{recursive:true,force:true});await mkdir('dist/server',{recursive:true});await walk('web');
// Hojas de estilo: cada página recibe un solo archivo con todas sus hojas en el mismo orden (menos peticiones, mismo resultado).
{const {createHash}=await import('node:crypto');const cssCache=new Map();
 const readCss=async(name,seen)=>{if(seen.has(name))return '';seen.add(name);let css=cssCache.get(name);if(css===undefined){css=await readFile('web/'+name,'utf8');cssCache.set(name,css);}
  const remote=[];css=await replaceAsync(css,/@import\s+url\((['"]?)([^'")]+)\1\)\s*;?/g,async(_,q,url)=>{if(/^https?:/.test(url)){remote.push(`@import url('${url}');`);return '';}return (await readCss(url.split('?')[0],seen)).body;});
  return {body:css,remote};};
 async function replaceAsync(str,re,fn){const parts=[];let last=0;for(const m of str.matchAll(re)){parts.push(str.slice(last,m.index),await fn(...m));last=m.index+m[0].length;}parts.push(str.slice(last));return parts.join('');}
 for(const [path,asset] of Object.entries(assets)){
  if(!asset.type.startsWith('text/html'))continue;
  const links=[...asset.body.matchAll(/<link rel="stylesheet" href="([a-z0-9-]+\.css)(?:\?v=\d+)?">\s*/g)];if(links.length<2||path.includes('/box/'))continue;
  const seen=new Set(),remote=[],bodies=[];for(const m of links){const r=await readCss(m[1],seen);remote.push(...(r.remote||[]));bodies.push(`/* ${m[1]} */\n`+r.body);}
  const css=[...new Set(remote)].join('\n')+'\n'+bodies.join('\n');const name='site-'+createHash('sha256').update(css).digest('hex').slice(0,12)+'.css';
  await writeFile('dist/client/'+name,css);
  let body=asset.body,first=true;for(const m of links){body=body.replace(m[0],first?`<link rel="stylesheet" href="${name}">\n`:'');first=false;}
  asset.body=body;
 }}
await writeFile('dist/server/asset-map.js','export const assets='+JSON.stringify(assets)+';\n');
await writeFile('dist/server/entry.js',"import {assets} from './asset-map.js'; import {createHandler} from '../../worker/account-worker.js'; export default createHandler({assets});\n");
await build({entryPoints:['dist/server/entry.js'],bundle:true,format:'esm',platform:'browser',target:'es2022',outfile:'dist/server/index.js',minify:true,logLevel:'info'});
await rm('dist/server/entry.js');await rm('dist/server/asset-map.js');await mkdir('dist/.openai',{recursive:true});try{await copyFile('.openai/hosting.json','dist/.openai/hosting.json');}catch(error){if(error.code!=='ENOENT')throw error;}
console.log('Built server-protected tools; public assets contain no tool HTML or processing scripts.');
