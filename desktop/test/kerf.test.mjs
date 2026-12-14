import assert from 'node:assert/strict';
import {compensateCut} from '../renderer/job-extra.js';
const sq = (x, y, w) => [[x, y], [x + w, y], [x + w, y + w], [x, y + w]];
const off = (r, d) => { const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]); return [[Math.min(...xs) - d, Math.min(...ys) - d], [Math.max(...xs) + d, Math.min(...ys) - d], [Math.max(...xs) + d, Math.max(...ys) + d], [Math.min(...xs) - d, Math.max(...ys) + d]]; };
const els = [{id: 'a', stroke: {color: '#ff0000', widthMm: 0.1}, fill: null, subpaths: [{points: sq(0, 0, 100), closed: true}, {points: sq(40, 40, 20), closed: true}]},
  {id: 'b', stroke: {color: '#0000ff', widthMm: 0.1}, fill: null, subpaths: [{points: sq(10, 10, 5), closed: true}]},
  {id: 'c', noKerf: true, stroke: {color: '#ff0000', widthMm: 0.1}, fill: null, subpaths: [{points: sq(200, 0, 10), closed: true}]}];
// Kerf: el contorno exterior crece, el hueco se encoge, el azul no cambia y lo de Box (noKerf) tampoco.
const k = compensateCut(els, {kerf: 0.2, offset: off});
const a = k.find((e) => e.id === 'a-k').subpaths;
assert.deepEqual(a[0].points[0], [-0.1, -0.1]); assert.deepEqual(a[1].points[0], [40.1, 40.1]);
assert.deepEqual(k.find((e) => e.id === 'b').subpaths[0].points, sq(10, 10, 5));
assert.deepEqual(k.find((e) => e.id === 'c-k').subpaths[0].points, sq(200, 0, 10));
// Puentes: 4 de 1 mm en el contorno exterior; el hueco queda cerrado.
const t = compensateCut(els, {tabs: {enabled: true, count: 4, width: 1}}).find((e) => e.id === 'a-k').subpaths;
assert.equal(t.filter((s) => !s.closed).length, 4); assert.equal(t.filter((s) => s.closed).length, 1);
const len = t.filter((s) => !s.closed).reduce((S, s) => { let L = 0; for (let i = 1; i < s.points.length; i++) L += Math.hypot(s.points[i][0] - s.points[i - 1][0], s.points[i][1] - s.points[i - 1][1]); return S + L; }, 0);
assert.ok(Math.abs(len - 396) < 1e-6);
// Sin kerf ni puentes: no se toca nada.
assert.equal(compensateCut(els, {}), els);
console.log('kerf y puentes: ok');
