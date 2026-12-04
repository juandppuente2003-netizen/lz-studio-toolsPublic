import assert from 'node:assert/strict';
import {safeNavigationTarget,canReturnToTarget} from './src/navigation-target.js';
const routes={editor:'editor.html',remove:'editor.html?tool=remove',caps3d:'gorras-3d.html',capphoto:'gorra-frente.html',tumbler3d:'termos-3d.html'},state={profile:{blocked:false},tools:[{id:'editor',enabled:true},{id:'caps3d',enabled:true},{id:'capphoto',enabled:true},{id:'tumbler3d',enabled:true}]};
for(const target of ['box/index.html','box/index.html?celular=1','dtf.html','editor.html?tool=remove']){assert.equal(safeNavigationTarget(target,routes),target);assert.equal(canReturnToTarget(target,state,routes),true);}
for(const value of ['https://evil.example','//evil.example','../admin','javascript:alert(1)'])assert.equal(safeNavigationTarget(value,routes),'dtf.html');
assert.equal(canReturnToTarget('box/index.html',{...state,profile:{blocked:true}},routes),false);assert.equal(canReturnToTarget('box/index.html',null,routes),false);
assert.equal(canReturnToTarget('editor.html',{...state,tools:[{id:'editor',enabled:false}]},routes),false);
// Herramientas 3D: después de iniciar sesión se regresa a la herramienta, no al inicio.
for(const target of ['gorras-3d.html','gorra-frente.html','termos-3d.html']){assert.equal(safeNavigationTarget(target,routes),target);assert.equal(canReturnToTarget(target,state,routes),true);}
assert.equal(safeNavigationTarget('gorras-3d.html?x=1',routes),'gorras-3d.html');assert.equal(safeNavigationTarget('https://evil.example/gorras-3d.html',routes),'dtf.html');
assert.equal(canReturnToTarget('termos-3d.html',{...state,profile:{blocked:true}},routes),false);assert.equal(canReturnToTarget('termos-3d.html',{...state,tools:[{id:'tumbler3d',enabled:false}]},routes),false);
console.log('PASS: Box/catalog/tool returns, blocked accounts, disabled tools and redirect allowlist');
