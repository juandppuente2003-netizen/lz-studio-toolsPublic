// Etapa 4 · revisión de diseños y trayectorias (sin interfaz).
import assert from 'node:assert/strict';
import {reviewDesign, applyFix} from '../renderer/review.js';
import {mergeShared, heatEstimate, pathLength, travelMm} from '../renderer/toolpath.js';
import {smartOrder} from '../renderer/job-extra.js';

const RED = {color: '#ff0000', widthMm: 0.1}, BLUE = {color: '#0000ff', widthMm: 0.1};
const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const el = (id, stroke, subpaths) => ({id, stroke, fill: null, subpaths});
const pieces = [{name: 'Parche A', partId: 'pa', instId: 'ia'}, {name: 'Parche B', partId: 'pb', instId: 'ib'}];
const design = {elements: [
  el('i0-e1', RED, [{points: rect(0, 0, 40, 40), closed: true}, {points: rect(0, 0, 40, 40), closed: true}]),      // duplicado en la pieza A
  el('i0-e2', BLUE, [{points: [[5, 5], [30, 5]], closed: false}]),                                                 // marcado abierto: permitido
  el('i0-e3', RED, [{points: [[10, 10], [20, 10], [20, 20], [10, 20], [10.3, 10]], closed: false}]),              // casi cerrado (0.3 mm)
  el('i0-e4', RED, [{points: [[50, 50], [50.01, 50]], closed: false}]),                                            // degenerado
  el('i1-e1', RED, [{points: rect(40, 0, 40, 40), closed: true}, {points: rect(60, 10, 0.2, 0.2), closed: true}]), // comparte lado con A · detalle < kerf
  el('i1-e5', RED, [{points: [[45, 30], [75, 30]], closed: false}]),                                               // ranura intencional (abierta, 30 mm)
]};
const ops = [{id: 'op-corte', name: 'Corte', type: 'vector', enabled: true, count: 2, speed: 0, passes: 1, power: 70}, {id: 'op-marcado', name: 'Marcado', enabled: true, count: 1, speed: 60, passes: 1, power: 30}];
const f = reviewDesign({design, pieces, sheet: 0, kerf: 0.2, ops, board: 'M3', overlapping: new Set([1])});
const kinds = (k) => f.filter((x) => x.kind === k);
assert.equal(kinds('duplicate').length, 1, 'duplicado'); assert.equal(kinds('duplicate')[0].piece, 'Parche A');
assert.equal(kinds('open').filter((x) => x.fix === 'close').length, 1, 'casi cerrado con corrección');
assert.ok(kinds('open').some((x) => x.sev === 'info' && x.fix === null), 'ranura abierta: solo aviso, sin corregir');
assert.ok(!f.some((x) => x.kind === 'open' && x.elId === 'e2'), 'el marcado abierto se permite');
assert.equal(kinds('degenerate').length, 1);
assert.equal(kinds('kerf').length, 1);
assert.ok(kinds('shared')[0].savedMm >= 40 - 1e-6, 'lado compartido de 40 mm');
assert.equal(kinds('params')[0].sev, 'error'); assert.match(kinds('params')[0].reason, /velocidad/);
assert.equal(kinds('overlap')[0].piece, 'Parche B');
assert.equal(f[0].sev, 'error', 'errores primero');
for (const x of f) for (const k of ['piece', 'sheet', 'sev', 'reason', 'action']) assert.ok(x[k] !== undefined, `${x.kind} tiene ${k}`);
// Cortes compartidos: solo informa (el optimizador de cortes ya los une); con puentes, avisa.
assert.equal(kinds('shared')[0].fix, null);
assert.equal(reviewDesign({design, pieces, kerf: 0, ops: [], tabs: true}).find((x) => x.kind === 'shared').sev, 'warn');
// Correcciones.
const els = [{id: 'e3', subpaths: [{points: [[0, 0], [1, 0], [1, 1], [0.2, 0]], closed: false}]}, {id: 'e1', subpaths: [{points: rect(0, 0, 4, 4), closed: true}, {points: rect(0, 0, 4, 4), closed: true}]}];
assert.equal(applyFix(els, {elId: 'e3', sub: 0, fix: 'close'})[0].subpaths[0].closed, true);
assert.equal(applyFix(els, {elId: 'e1', sub: 1, fix: 'remove'})[1].subpaths.length, 1);
// Mismo problema en todas las copias: una sola vez.
{
  const many = {elements: [0, 1, 2].map((k) => el(`i${k}-e9`, RED, [{points: rect(k * 50, 0, 40, 40), closed: true}, {points: rect(k * 50, 0, 40, 40), closed: true}]))};
  const g = reviewDesign({design: many, pieces: [0, 1, 2].map((k) => ({name: 'Parche', partId: 'pp', instId: 'i' + k}))});
  assert.equal(g.filter((x) => x.kind === 'duplicate').length, 1); assert.match(g.find((x) => x.kind === 'duplicate').piece, /3 copias/);
}

// Trayectorias finales: unificar ahorra exactamente el lado compartido y no pierde corte.
{
  const sq = (x, y) => ({points: rect(x, y, 40, 40), closed: true});
  const before = [sq(0, 0), sq(40, 0), sq(80, 0)], total = before.reduce((t, p) => t + pathLength(p), 0);
  const r = mergeShared(before);
  assert.ok(Math.abs(r.savedMm - 80) < 1e-6); assert.ok(Math.abs(r.paths.reduce((t, p) => t + pathLength(p), 0) - (total - 80)) < 1e-6);
  // Piezas separadas por el kerf de Box (0.2 mm) no se unifican.
  assert.equal(mergeShared([sq(0, 0), {points: rect(40.2, 0, 40, 40), closed: true}]).savedMm, 0);
}
// Orden alternado: respeta adentro-antes-que-afuera y reparte el calor (menor concentración relativa).
{
  const pieces4 = [];
  for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) { const x = i * 22, y = j * 22; pieces4.push({points: rect(x + 6, y + 6, 8, 8), closed: true}, {points: rect(x, y, 20, 20), closed: true}); }
  const near = smartOrder(pieces4, [0, 0]), spread = smartOrder(pieces4, [0, 0], {spread: true});
  for (const order of [near, spread]) for (let k = 0; k < order.length; k++) { const p = order[k]; if (p.points.length && Math.abs(pathLength(p) - 80) < 1e-6) assert.ok(Math.abs(pathLength(order[k - 1]) - 32) < 1e-6, 'el hueco va justo antes de su contorno'); }
  const hN = heatEstimate([{paths: near, speed: 10, passes: 1}]), hS = heatEstimate([{paths: spread, speed: 10, passes: 1}]);
  assert.ok(hS.max < hN.max, `alternado baja el pico relativo (${hS.max.toFixed(2)} < ${hN.max.toFixed(2)})`);
  assert.ok(travelMm(spread) > travelMm(near), 'a cambio, más traslado');
  console.log(`calor relativo: por cercanía ${hN.max.toFixed(2)} · alternado ${hS.max.toFixed(2)} · traslado ${travelMm(near).toFixed(0)} → ${travelMm(spread).toFixed(0)} mm`);
}
console.log(`revisión: ${f.length} hallazgos (duplicado, casi cerrado, ranura, degenerado, kerf, compartido, parámetros, encimada) · trayectorias OK`);
