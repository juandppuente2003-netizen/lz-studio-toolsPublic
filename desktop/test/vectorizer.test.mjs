/** Motor del vectorizador contra figuras de medida conocida (dibujadas aquí, con y sin ruido). */
import assert from 'node:assert/strict';
import {vectorizeImage, PRESETS, flattenPath, ringArea, scaleResult, grainFor, trueColors} from '../renderer/vectorizer.js';
import {planTiles, aiScale} from '../renderer/vectorizer-ai.js';
let seed = 5; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
/** Imagen con orillas suavizadas: color(x, y) se promedia en 4 × 4 muestras por píxel. */
function paint(w, h, color, {noise = 0, light = null} = {}) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = [0, 0, 0]; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { const q = color(x + (i + .5) / 4, y + (j + .5) / 4); for (let k = 0; k < 3; k++) c[k] += q[k] / 16; } const L = light ? light(x / w, y / h) : 1, n = (rnd() - .5) * noise; for (let k = 0; k < 3; k++) data[(y * w + x) * 4 + k] = c[k] * L + n; data[(y * w + x) * 4 + 3] = 255; }
  return {data, width: w, height: h};
}
const K = [0, 0, 0], B = [255, 255, 255], R = [220, 30, 30], Y = [250, 200, 30], bw = (f) => (x, y) => (f(x, y) ? K : B);
const only = (r) => { assert.equal(r.layers.length, 1); return r.layers[0].paths; };

{ // Círculo: centro y radio con error menor a 0.1 px, 4 nodos, aun con ruido.
  for (const noise of [0, 40]) { const p = only(vectorizeImage(paint(200, 200, bw((x, y) => Math.hypot(x - 90.3, y - 104.7) < 50.4), {noise}), PRESETS.logo)); assert.equal(p.length, 1); assert.equal(p[0].segs.length, 4); const f = flattenPath(p[0]); for (const q of f) assert.ok(Math.abs(Math.hypot(q[0] - 90.3, q[1] - 104.7) - 50.4) < 0.15, 'círculo'); }
}
{ // Cuadro girado: 4 esquinas en su lugar y lados rectos.
  const a = 0.35, c = Math.cos(a), s = Math.sin(a), corner = [[-60, -40], [60, -40], [60, 40], [-60, 40]].map(([x, y]) => [120 + x * c - y * s, 110 + x * s + y * c]);
  const p = only(vectorizeImage(paint(240, 220, bw((x, y) => { const u = (x - 120) * c + (y - 110) * s, v = -(x - 120) * s + (y - 110) * c; return Math.abs(u) < 60 && Math.abs(v) < 40; })), PRESETS.logo));
  assert.equal(p[0].segs.length, 4, 'cuatro nodos'); for (const k of corner) assert.ok(p[0].segs.some((q) => Math.hypot(q.x - k[0], q.y - k[1]) < 0.3), 'esquina en punta'); assert.ok(p[0].segs.every((q) => q.ox === 0 && q.ix === 0), 'lados rectos');
}
{ // Anillo: contorno y hueco. Invertir: el fondo con dos… piezas.
  const im = paint(160, 160, bw((x, y) => { const d = Math.hypot(x - 80, y - 80); return d < 60 && d > 45; })), p = only(vectorizeImage(im, PRESETS.logo)); assert.equal(p.length, 2); assert.equal(p.filter((q) => q.hole).length, 1);
  assert.ok(Math.abs(vectorizeImage(im, PRESETS.logo).layers[0].area - Math.PI * (3600 - 2025)) < 25, 'área del anillo'); assert.equal(only(vectorizeImage(im, {...PRESETS.logo, invert: true})).length, 3);
}
{ // Foto de papel con sombra fuerte: un umbral fijo falla, «Foto o dibujo» no.
  const im = paint(300, 220, (x, y) => (Math.hypot(x - 70, y - 110) < 30 || Math.hypot(x - 230, y - 110) < 30 ? [40, 40, 40] : [235, 235, 235]), {noise: 14, light: (u) => 1 - 0.68 * u});
  const p = only(vectorizeImage(im, PRESETS.dibujo)); assert.equal(p.length, 2, 'dos círculos, sin sombra'); for (const q of p) assert.ok(Math.abs(q.area - Math.PI * 900) < 130);
}
{ // Manchas: se ignoran las chicas.
  const p = only(vectorizeImage(paint(150, 150, bw((x, y) => (x > 50 && x < 100 && y > 50 && y < 100) || (x > 10 && x < 12 && y > 10 && y < 12))), PRESETS.logo)); assert.equal(p.length, 1);
}
{ // Colores: tres tintas, sin inventar tonos en las orillas, y dos colores vecinos comparten el borde.
  const im = paint(240, 160, (x, y) => (Math.hypot(x - 90, y - 80) < 30 ? Y : x > 20 && x < 200 && y > 20 && y < 140 ? (x > 130 ? K : R) : B)), r = vectorizeImage(im, PRESETS.colores);
  assert.equal(r.layers.length, 3, r.layers.map((l) => l.color).join()); const sum = r.layers.reduce((t, l) => t + l.area, 0); assert.ok(Math.abs(sum - 180 * 120) < 40, 'embonan: las áreas suman el total ' + sum);
  const st = vectorizeImage(im, {...PRESETS.colores, stacked: true}); assert.ok(Math.abs(st.layers[0].area - 180 * 120) < 25, 'encimados: el primero cubre toda la base');
}
{ // Línea central: una cruz de 6 px de ancho son 2 líneas; un aro, una línea cerrada.
  const p = only(vectorizeImage(paint(200, 200, bw((x, y) => (Math.abs(x - 100) < 3 && y > 30 && y < 170) || (Math.abs(y - 100) < 3 && x > 30 && x < 170))), PRESETS.lineas)); assert.equal(p.length, 2, 'dos líneas'); for (const q of p) assert.ok(!q.closed && flattenPath(q).every(([x, y]) => Math.min(Math.abs(x - 100), Math.abs(y - 100)) < 0.8), 'por el centro');
  const o = only(vectorizeImage(paint(200, 200, bw((x, y) => Math.abs(Math.hypot(x - 100, y - 100) - 60) < 3)), PRESETS.lineas)); assert.equal(o.length, 1); assert.ok(o[0].closed); assert.ok(Math.abs(Math.abs(ringArea(flattenPath(o[0]))) - Math.PI * 3600) < 120);
}
{ // Casos límite: imagen vacía, toda negra, de 1 px y transparente no revientan.
  for (const im of [paint(40, 40, () => B), paint(40, 40, () => K), paint(1, 1, () => K), {data: new Uint8ClampedArray(1600 * 4), width: 40, height: 40}]) for (const o of Object.values(PRESETS)) vectorizeImage(im, o);
  assert.equal(vectorizeImage({data: new Uint8ClampedArray(6400), width: 40, height: 40}, PRESETS.logo).layers.length, 0, 'transparente = nada');
}
{ // Limpieza con IA: bloques sin huecos ni encimes, lo liso no se procesa y el resultado regresa a la medida original.
  const im = paint(300, 250, bw((x, y) => Math.hypot(x - 60, y - 60) < 30)), {busy, flat} = planTiles(im); assert.equal([...busy, ...flat].reduce((t, q) => t + q.w * q.h, 0), 300 * 250); assert.equal(busy.length, 1); assert.deepEqual([busy[0].x, busy[0].y], [0, 0]);
  const tc = trueColors({palette: [{color: '#e02323'}, {color: '#000000'}], layers: [{color: '#e02323', paths: []}]}, paint(60, 60, (x) => (x < 30 ? [221, 34, 34] : [0, 0, 0]))); assert.equal(tc.layers[0].color, '#dd2222'); assert.equal(tc.palette[1].color, '#000000');
  assert.deepEqual([aiScale(500, 300), aiScale(1000, 300), aiScale(2000, 300)], [4, 2, 1]); assert.equal(grainFor(160, 160, 4), 1); assert.ok(grainFor(600, 300, 4) > 2); assert.equal(grainFor(2000, 2000, 1), 1);
  const r = scaleResult(vectorizeImage(paint(400, 400, bw((x, y) => Math.hypot(x - 200, y - 160) < 80)), PRESETS.logo), 1 / 4), p = r.layers[0].paths[0], f = flattenPath(p); assert.ok(Math.abs(Math.abs(ringArea(f)) - Math.PI * 400) < 8); assert.ok(Math.abs(p.area - Math.PI * 400) < 12); const xs = f.map((q) => q[0]); assert.ok(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - 50) < 0.2);
}
console.log('vectorizador: círculo, esquinas, huecos, sombra, manchas, colores y línea central OK');
