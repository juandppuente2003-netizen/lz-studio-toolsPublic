// Etapa 5 · acomodo y sobrantes (motor de acomodo, sin interfaz).
import assert from 'node:assert/strict';
import {setup, optimize} from '../renderer/nest-core.js';
import {rotatePoint} from '../renderer/nest-core.js';

const rect = (w, h) => [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
const place = (ring, p) => ring.map((q) => { const r = rotatePoint(q, p.deg); return [r[0] + p.x, r[1] + p.y]; });
const segD = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0; return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
const ringDist = (A, B) => { let d = Infinity; for (const R of [[A, B], [B, A]]) for (const p of R[0]) for (let i = 0; i < R[1].length; i++) d = Math.min(d, segD(p, R[1][i], R[1][(i + 1) % R[1].length])); return d; };
const pip = ([x, y], r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
const run = (input, ms = 4000) => { const P = setup(input); return {P, r: optimize(P, {seed: 1, timeLimitMs: ms, earlyStopMs: 1500, greedy: true}).best}; };
function checkGaps(r, ringOf, {spacing, margin, W, H}) {
  const placed = r.placements.map((p) => ({sheet: p.sheet, ring: place(ringOf(p.key), p)}));
  let minGap = Infinity, minEdge = Infinity;
  for (const a of placed) for (const [x, y] of a.ring) minEdge = Math.min(minEdge, x, y, W - x, H - y);
  for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) if (placed[i].sheet === placed[j].sheet) minGap = Math.min(minGap, ringDist(placed[i].ring, placed[j].ring));
  assert.ok(minGap >= spacing - 1e-6, `separación real ${minGap.toFixed(3)} ≥ ${spacing}`); assert.ok(minEdge >= margin - 1e-6, `margen real ${minEdge.toFixed(3)} ≥ ${margin}`);
  return {minGap, minEdge, placed};
}

// 24 rectángulos de 80 × 40 en 400 × 400, margen 3, separación 2, giro 90°, precisión 0.5.
{
  const input = {sheet: {width: 400, height: 400}, spacing: 2, margin: 3, cell: 0.5, rotationStep: 90, maxSheets: 1, items: [{key: 'r', rings: [rect(80, 40)], area: 3200, rotate: true, copies: 24}]};
  const {r} = run(input);
  assert.equal(r.unplaced, 0, 'caben los 24'); assert.equal(r.placements.length, 24);
  const sheetPct = r.partArea / (400 * 400) * 100;
  assert.equal(Math.round(sheetPct), 48, '48 % de la hoja completa');
  const g = checkGaps(r, () => rect(80, 40), {spacing: 2, margin: 3, W: 400, H: 400});
  console.log(`24 rectángulos: 24/24 · ${sheetPct.toFixed(1)}% de la hoja · ${(r.usage * 100).toFixed(1)}% de la franja usada (${r.used.width} × ${r.used.height} mm) · separación mín ${g.minGap.toFixed(2)} mm · margen mín ${g.minEdge.toFixed(2)} mm`);
}
// Varias hojas: 60 rectángulos no caben en una; se reparten sin encimarse.
{
  const input = {sheet: {width: 400, height: 400}, spacing: 2, margin: 3, cell: 0.5, rotationStep: 90, maxSheets: 5, items: [{key: 'r', rings: [rect(80, 40)], area: 3200, rotate: true, copies: 60}]};
  const {r} = run(input, 3000);
  assert.equal(r.unplaced, 0); assert.ok(r.sheets >= 2);
  checkGaps(r, () => rect(80, 40), {spacing: 2, margin: 3, W: 400, H: 400});
}
// Huecos: piezas chicas dentro del hueco de un marco.
{
  const frame = [rect(120, 120), rect(100, 100)];
  const input = {sheet: {width: 140, height: 140}, spacing: 2, margin: 3, cell: 0.5, rotationStep: 90, maxSheets: 1, items: [{key: 'm', rings: frame, area: 120 * 120 - 100 * 100, rotate: false, copies: 1}, {key: 'c', rings: [rect(40, 40)], area: 1600, rotate: true, copies: 4}]};
  const {r} = run(input, 3000);
  const m = r.placements.find((p) => p.key === 'm'), inside = r.placements.filter((p) => p.key === 'c' && Math.abs(p.x - m.x) < 50 && Math.abs(p.y - m.y) < 50);
  assert.equal(r.unplaced, 0); assert.equal(inside.length, 4, `piezas dentro del hueco: ${inside.length}`);
}
// Retazo irregular (en L) con una zona inútil: todo queda dentro del contorno y fuera de la zona.
{
  const L = [[0, 0], [300, 0], [300, 120], [140, 120], [140, 260], [0, 260]], bad = [[[20, 20], [80, 20], [80, 70], [20, 70]]];
  const input = {sheet: {width: 300, height: 260}, spacing: 2, margin: 3, cell: 0.5, rotationStep: 90, maxSheets: 1, sheetSpecs: [{outline: L, obstacles: [bad]}], items: [{key: 'r', rings: [rect(50, 30)], area: 1500, rotate: true, copies: 40}]};
  const {r} = run(input, 3000);
  assert.ok(r.placements.length > 10, `colocadas ${r.placements.length}`);
  for (const p of r.placements) {
    const ring = place(rect(50, 30), p);
    for (const q of ring) assert.ok(pip(q, L), 'dentro del retazo');
    const edge = Math.min(...ring.map((q) => Math.min(...L.map((a, i) => segD(q, a, L[(i + 1) % L.length])))));
    assert.ok(edge >= 3 - 1e-6, `margen al contorno ${edge.toFixed(2)}`);
    assert.ok(ringDist(ring, bad[0]) >= 2 - 1e-6 && !pip(ring[0], bad[0]), 'lejos de la zona inútil');
  }
  console.log(`retazo en L: ${r.placements.length} de 40 colocadas (las demás no caben), todas dentro, a ≥ 3 mm de la orilla y ≥ 2 mm de la zona inútil`);
}
// Piezas bloqueadas: dos piezas fijas en la hoja; el resto se acomoda sin tocarlas.
{
  const fixed = [[[100, 100], [180, 100], [180, 140], [100, 140]], [[250, 250], [330, 250], [330, 290], [250, 290]]];
  const input = {sheet: {width: 400, height: 400}, spacing: 2, margin: 3, cell: 0.5, rotationStep: 90, maxSheets: 1, sheetSpecs: [{obstacles: fixed.map((f) => [f])}], items: [{key: 'r', rings: [rect(80, 40)], area: 3200, rotate: true, copies: 22}]};
  const {r} = run(input, 3000);
  assert.equal(r.unplaced, 0, 'caben las 22 junto a las 2 bloqueadas');
  for (const p of r.placements) for (const f of fixed) assert.ok(ringDist(place(rect(80, 40), p), f) >= 2 - 1e-6, 'separación con la bloqueada');
}
console.log('acomodo etapa 5: 24 rectángulos, varias hojas, huecos, retazo irregular y piezas bloqueadas OK');

// Retazos: inventario, reserva y consumo sin descontar dos veces; detección del contorno con imagen sintética.
import {createOffcutStore, detectOutline, suggestMaterial, ringArea} from '../renderer/offcuts.js';
{
  const mem = new Map(), storage = {getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v)};
  const st = createOffcutStore(storage);
  const o = st.add({material: 'mdf3', materialName: 'MDF 3 mm', thickness: 3, outline: [[10, 10], [210, 10], [210, 90], [110, 90], [110, 160], [10, 160]], unusable: [[[20, 20], [40, 20], [40, 40], [20, 40]]], location: 'Rack 2'});
  assert.deepEqual(o.outline[0], [0, 0], 'contorno normalizado a (0,0)'); assert.equal(o.width, 200); assert.equal(o.height, 150);
  assert.equal(o.area, 200 * 80 + 100 * 70 - 400, 'área útil = contorno − zona inútil');
  assert.ok(st.reserve(o.id, 1042)); assert.equal(st.get(o.id).status, 'reservado'); assert.equal(st.get(o.id).reservedFor, 1042);
  assert.equal(st.consume(o.id, 'job-1'), true, 'primer consumo'); assert.equal(st.consume(o.id, 'job-1'), false, 'no se descuenta dos veces'); assert.equal(st.consume(o.id, 'job-2'), false);
  assert.equal(st.get(o.id).consumedBy, 'job-1'); assert.equal(st.available().length, 0);
  assert.equal(createOffcutStore(storage).get(o.id).status, 'usado', 'persiste');
}
{
  // Cama oscura (40) y retazo claro (200) en forma de L, 1 mm por píxel, con ruido.
  const w = 300, h = 220, g = new Uint8Array(w * h); let s = 7; const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const inL = (x, y) => (x >= 40 && x < 240 && y >= 30 && y < 110) || (x >= 40 && x < 130 && y >= 30 && y < 190);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] = Math.max(0, Math.min(255, (inL(x, y) ? 200 : 40) + (rnd() - 0.5) * 40));
  const d = detectOutline(g, w, h, {step: 1});
  const expected = 200 * 80 + 90 * 80;
  assert.ok(d && Math.abs(d.area - expected) / expected < 0.03, `área detectada ${d?.area} ≈ ${expected}`);
  assert.ok(d.outline.length >= 6 && d.outline.length <= 12, `vértices ${d.outline.length}`);
  assert.ok(d.confidence > 0.6, `confianza ${d.confidence.toFixed(2)}`);
  // Sin contraste: no inventa un contorno confiable.
  const flat = new Uint8Array(w * h).fill(120); const z = detectOutline(flat, w, h);
  assert.ok(!z || z.confidence < 0.3);
  const sug = suggestMaterial([190, 150, 105], [{id: 'mdf3', name: 'MDF 3 mm', color: '#c49a6c'}, {id: 'acrneg3', name: 'Acrílico negro', color: '#151515'}]);
  assert.equal(sug.options[0].id, 'mdf3'); assert.ok(['media', 'alta'].includes(sug.uncertainty));
  assert.ok(!('speed' in sug) && !('power' in sug), 'nunca propone parámetros del láser');
  console.log(`retazos: inventario y consumo único OK · contorno detectado ${d.outline.length} vértices, área ${Math.round(d.area)} mm² (real ${expected}), confianza ${d.confidence.toFixed(2)}`);
}
