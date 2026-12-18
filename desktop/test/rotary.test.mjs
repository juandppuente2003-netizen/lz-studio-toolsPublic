import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {interleave} from '../renderer/job-extra.js';
import {bedDesign, makePart} from '../renderer/parts.js';

// Rotativo: la altura se multiplica desde el borde superior de la hoja; X no cambia.
const el = {id: 'a', z: 1, tag: 'path', fill: null, stroke: {color: '#0000ff', widthMm: 0.2}, subpaths: [{points: [[0, 0], [10, 0], [10, 40]], closed: false}]};
const part = makePart([el], [], [], 'p');
const parts = new Map([['p', part]]);
const inst = [{part: 'p', x: 50, y: 60, rot: 0}];
const flat = bedDesign(parts, inst, {offset: [5, 20]});
const rot = bedDesign(parts, inst, {offset: [5, 20], scaleY: 1.5});
assert.ok(Math.abs(rot.bbox.height - flat.bbox.height * 1.5) < 1e-9);
assert.ok(Math.abs(rot.bbox.width - flat.bbox.width) < 1e-9);
assert.ok(Math.abs((rot.bbox.y - 20) - (flat.bbox.y - 20) * 1.5) < 1e-9, 'escala desde el borde superior de la hoja');

// Pasadas intercaladas: 3 pasadas con paso 6 → desplazamientos 0, 2 y 4 unidades (0.0508 mm).
const wire = (y, h) => ({type: 'raster', name: 'Imagen', speed: 200, passes: 3, pauseBefore: true, raster: {x: 10, y, step: 6, width: 100, height: h, png: 'x', bidirectional: true}});
const job = {bed: {width: 400, height: 400}, operations: [wire(10, 50), {type: 'vector', name: 'Corte', passes: 2, paths: []}]};
interleave(job, [{op: {interleave: true}}, {op: {}}]);
assert.equal(job.operations.length, 4);
assert.deepEqual(job.operations.slice(0, 3).map((o) => Math.round((o.raster.y - 10) / 0.0254)), [0, 2, 4]);
assert.ok(job.operations[0].pauseBefore && !job.operations[1].pauseBefore && !job.operations[2].pauseBefore);
assert.ok(job.operations.slice(0, 3).every((o) => o.passes === 1));
assert.equal(job.operations[3].passes, 2, 'el corte no cambia');
// Sin marcar, no cambia nada.
const plain = {bed: {width: 400, height: 400}, operations: [wire(10, 50)]};
interleave(plain, [{op: {interleave: false}}]);
assert.equal(plain.operations.length, 1);
// Pegado al borde inferior: se corre hacia arriba.
const edge = {bed: {width: 400, height: 400}, operations: [wire(400 - 50 * 6 * 0.0254, 50)]};
interleave(edge, [{op: {interleave: true}}]);
for (const o of edge.operations) assert.ok(o.raster.y + 50 * 6 * 0.0254 <= 400 + 1e-6);
console.log('rotary OK');

// Sentido invertido: el diseño se refleja dentro de la hoja (y escala desde el borde superior).
{
  const sheetH = 200;
  const mir = bedDesign(parts, inst, {offset: [5, 20], scaleY: 1.5, mirrorH: sheetH});
  assert.ok(Math.abs(mir.bbox.height - rot.bbox.height) < 1e-9, 'mismo alto');
  // Sin escala: lo que estaba a d mm del borde superior queda a d mm del borde inferior.
  const flatM = bedDesign(parts, inst, {offset: [5, 20], mirrorH: sheetH});
  const dTop = flat.bbox.y - 20, dBottom = (20 + sheetH) - (flatM.bbox.y + flatM.bbox.height);
  assert.ok(Math.abs(dTop - dBottom) < 1e-9, 'reflejo dentro de la hoja');
  assert.ok(Math.abs((mir.bbox.y - 20) - (flatM.bbox.y - 20) * 1.5) < 1e-9, 'escala desde el borde superior');
  console.log('rotary sentido invertido OK');
}
