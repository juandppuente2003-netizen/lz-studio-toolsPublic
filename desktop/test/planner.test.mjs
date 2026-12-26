/** Planificador de corte: nada se pierde, lo de adentro va antes, y cada opción hace lo que dice. */
import assert from 'node:assert/strict';
import {smartOrder, travelOf} from '../renderer/job-extra.js';
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const area = (p) => { let s = 0; p.forEach((a, i) => { const b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; }); return s / 2; };
const sig = (p) => [...p.points.map((q) => q.map((v) => v.toFixed(4)).join())].sort().join('|') + p.closed;
const circle = (cx, cy, r, n = 48) => Array.from({length: n}, (_, i) => [cx + r * Math.cos(i / n * 2 * Math.PI), cy + r * Math.sin(i / n * 2 * Math.PI)]);
let worse = 0, gain = 0;
for (let t = 0; t < 60; t++) {
  const paths = [], n = 3 + Math.floor(rnd() * 22);
  for (let i = 0; i < n; i++) { const x = (i % 6) * 45 + rnd() * 5, y = Math.floor(i / 6) * 45 + rnd() * 5; const own = [{points: rect(x, y, 36, 36), closed: true, id: i}, {points: circle(x + 12, y + 12, 6), closed: true, id: i, hole: true}]; if (rnd() < .4) own.push({points: [[x + 22, y + 25], [x + 32, y + 30]], closed: false, id: i, hole: true}); paths.push(...own); }
  for (let i = paths.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [paths[i], paths[j]] = [paths[j], paths[i]]; }
  const want = paths.map(sig).sort().join('\n');
  for (const opts of [{}, {spread: true}, {route: 'short'}, {route: 'rows'}, {route: 'cols'}, {start: 'corner', dir: 'cw'}, {route: 'short', start: 'corner', dir: 'ccw'}, {prioOf: (p) => (p.id === 1 ? -1 : p.id === 0 ? 1 : 0)}]) {
    const trace = [], out = smartOrder(paths, [0, 0], {...opts, trace});
    assert.equal(out.map(sig).sort().join('\n'), want, 'no se pierde ni se repite ninguna trayectoria');
    assert.equal(trace.length, out.length); trace.forEach((x, i) => assert.equal(x.path, out[i]));
    const done = new Set(); for (const p of out) { if (p.hole) assert.ok(!done.has(p.id), 'lo de adentro va antes que su contorno'); else done.add(p.id); }
    if (opts.dir) for (const p of out) if (p.closed) assert.equal(area(p.points) > 0, opts.dir === 'cw', 'sentido pedido');
    if (opts.start === 'corner') for (const p of out) if (p.closed && !p.hole) assert.ok(p.points.length === 4);
    if (opts.prioOf) { assert.equal(out[0].id, 1); assert.equal(out.at(-1).id, 0); }
  }
  const a = travelOf(smartOrder(paths, [0, 0])), b = travelOf(smartOrder(paths, [0, 0], {route: 'short'}));
  assert.ok(b <= a + 1e-6, 'el más corto nunca viaja más que por cercanía'); gain += 1 - b / a;
}
{ // En esquina: un contorno redondeado con una sola esquina arranca justo ahí.
  const drop = [...circle(50, 50, 20).slice(0, 40), [80, 40]], out = smartOrder([{points: drop, closed: true}], [0, 50], {start: 'corner'});
  const p = out[0].points, u = [p[0][0] - p.at(-1)[0], p[0][1] - p.at(-1)[1]], v = [p[1][0] - p[0][0], p[1][1] - p[0][1]];
  assert.ok((u[0] * v[0] + u[1] * v[1]) / Math.hypot(...u) / Math.hypot(...v) < Math.cos(35 * Math.PI / 180));
}
console.log(`planificador: 60 hojas al azar OK · «más corto» ahorra ${(gain / 60 * 100).toFixed(1)} % de traslado en promedio`);
