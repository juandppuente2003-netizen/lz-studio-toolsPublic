// Gorras 3D: contorno de placa (campo de distancia + marching squares) y mapeo sobre la corona.
import assert from 'node:assert/strict';
import {__test} from './web/cap3d-logo.js';
import {arcToAngles,crownPoint} from './web/cap3d-model.js';
const {marchingSquares,edt,area}=__test;
const W=120,H=100,mask=new Uint8Array(W*H);
for(let y=0;y<H;y++)for(let x=0;x<W;x++){const r=Math.hypot(x-60,y-50);if(r<30&&r>12)mask[y*W+x]=1;if(x>95&&x<110&&y>10&&y<20)mask[y*W+x]=1;}
const dOut=edt(mask,W,H,1),dIn=edt(mask,W,H,0),f=new Float64Array(W*H);for(let i=0;i<W*H;i++)f[i]=mask[i]?-dIn[i]+.5:dOut[i]-.5;
const at0=marchingSquares(f,W,H,0).map(l=>Math.round(area(l))).sort((a,b)=>a-b);
assert.equal(at0.length,3,'anillo exterior, hueco y rectángulo');
assert.ok(Math.abs(at0[2]-Math.PI*900)<60,'área del círculo exterior');
assert.ok(at0[0]<0&&Math.abs(-at0[0]-Math.PI*144)<30,'hueco con orientación inversa');
assert.equal(marchingSquares(f,W,H,8).filter(l=>area(l)>0).length,1,'un borde grande une las piezas');
// El mapeo de arco es continuo y monótono hacia arriba.
let last=-1;for(let Y=2;Y<11;Y+=0.25){const a=arcToAngles(0,Y),p=crownPoint(a.phi,a.theta);assert.ok(p.y>last,'altura creciente');last=p.y;}
const c=arcToAngles(0,6),r=arcToAngles(3,6);assert.ok(Math.abs(c.phi)<1e-6&&r.phi>0.25&&r.phi<0.45,'3 cm laterales ≈ 0.3 rad');
console.log('cap3d-tests: ok');
