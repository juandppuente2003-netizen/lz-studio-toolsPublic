// Explicit same-site destinations only; never accept arbitrary redirect URLs.
export const entryPages=['index.html','dtf.html','box/index.html','box/index.html?celular=1'];
// Herramientas que no están en el catálogo de la base de datos (siempre activas para quien inició sesión).
export const extraToolPages=['gorras-3d.html','gorra-frente.html','termos-3d.html'];
// Todas las páginas de herramientas que piden sesión. Una sola lista para el menú, el aviso de acceso y el regreso después de entrar.
export const toolPages=['premium.html','crop.html','editor.html','opacity.html','thickness.html','textures.html','text-creator.html','mockups.html','vectorize.html','analyzer.html','gang-sheet.html','color-enhance.html','upscale.html','extract.html',...extraToolPages];
const allowedPages=routes=>[...entryPages,...extraToolPages,...Object.values(routes)];
export function safeNavigationTarget(value,routes){
 if(typeof value!=='string')return 'dtf.html';
 const allowed=allowedPages(routes);
 if(allowed.includes(value))return value;
 // Misma página con otros parámetros: se regresa a la página sola (sin aceptar rutas externas).
 const base=value.split(/[?#]/)[0];
 return allowed.includes(base)?base:'dtf.html';
}
export function canReturnToTarget(target,state,routes){
 if(!state||state.profile?.blocked)return false;
 if(entryPages.includes(target)||extraToolPages.includes(target.split(/[?#]/)[0]))return true;
 return state.tools.some(t=>t.enabled!==false&&(routes[t.id]===target||(t.id==='editor'&&['editor.html?tool=remove','premium.html'].includes(target))));
}
