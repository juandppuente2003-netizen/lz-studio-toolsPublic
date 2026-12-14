import assert from 'node:assert/strict';
import {setup, optimize, evaluate, rotatePoint, ringArea} from '../renderer/nest-core.js';

// Distancia exacta entre piezas colocadas (segmentos) y contención.
const segDist = (p, q, a, b) => {
  const d = (P, A, B) => { const vx = B[0]-A[0], vy = B[1]-A[1], L = vx*vx+vy*vy; let t = L ? ((P[0]-A[0])*vx+(P[1]-A[1])*vy)/L : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(P[0]-A[0]-t*vx, P[1]-A[1]-t*vy); };
  const cr = (A,B,C) => (B[0]-A[0])*(C[1]-A[1])-(B[1]-A[1])*(C[0]-A[0]);
  const x = cr(p,q,a)*cr(p,q,b) < 0 && cr(a,b,p)*cr(a,b,q) < 0; if (x) return 0;
  return Math.min(d(p,a,b), d(q,a,b), d(a,p,q), d(b,p,q));
};
const inPoly = (pt, ring) => { let c = false; for (let i = 0, j = ring.length-1; i < ring.length; j = i++) { const a = ring[i], b = ring[j]; if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < (b[0]-a[0])*(pt[1]-a[1])/(b[1]-a[1])+a[0]) c = !c; } return c; };
const inMaterial = (pt, rings) => rings.reduce((c, r) => inPoly(pt, r) ? !c : c, false);
const deep = (q, rings) => inMaterial(q, rings) && rings.every((r) => r.every((a, i) => segDist(q, q, a, r[(i+1)%r.length]) > 1e-6));
const place = (rings, p) => rings.map((r) => r.map((q) => { const v = rotatePoint(q, p.deg); return [v[0] + p.x, v[1] + p.y]; }));

function check(input, result, label) {
  const placed = result.placements.map((p) => ({p, rings: place(input.items.find((i) => i.key === p.key).rings, p)}));
  let minGap = Infinity, minEdge = Infinity;
  for (const {rings} of placed) for (const r of rings) for (const q of r) minEdge = Math.min(minEdge, q[0], q[1], input.sheet.width - q[0], input.sheet.height - q[1]);
  for (let a = 0; a < placed.length; a++) for (let b = a + 1; b < placed.length; b++) {
    if (placed[a].p.sheet !== placed[b].p.sheet) continue;
    for (const ra of placed[a].rings) for (const rb of placed[b].rings)
      for (let i = 0; i < ra.length; i++) for (let j = 0; j < rb.length; j++) minGap = Math.min(minGap, segDist(ra[i], ra[(i+1)%ra.length], rb[j], rb[(j+1)%rb.length]));
    // Ningún vértice dentro del material de la otra pieza.
    for (const r of placed[a].rings) for (const q of r) assert.ok(!deep(q, placed[b].rings), label + ': pieza encimada');
    for (const r of placed[b].rings) for (const q of r) assert.ok(!deep(q, placed[a].rings), label + ': pieza encimada');
  }
  assert.ok(minGap >= input.spacing - 1e-6, `${label}: separación ${minGap.toFixed(3)} < ${input.spacing}`);
  assert.ok(minEdge >= input.margin - 1e-6, `${label}: margen ${minEdge.toFixed(3)} < ${input.margin}`);
  return {minGap, minEdge};
}

const rect = (w, h) => [[-w/2,-h/2],[w/2,-h/2],[w/2,h/2],[-w/2,h/2]];
const star = (R, r, n) => Array.from({length: 2*n}, (_, k) => { const a = Math.PI*k/n; const rr = k%2 ? r : R; return [rr*Math.cos(a), rr*Math.sin(a)]; });
const frame = [rect(120, 120), rect(100, 100)]; // marco con hueco grande

for (const cell of [1, 0.5]) for (const spacing of [0, 2, 5]) {
  const input = {sheet: {width: 400, height: 400}, spacing, margin: 3, cell, rotationStep: 15, maxSheets: 3,
    items: [
      {key: 'marco', rings: frame, area: 120*120-100*100, copies: 2},
      {key: 'estrella', rings: [star(30, 12, 5)], area: Math.abs(ringArea(star(30,12,5))), copies: 6},
      {key: 'tira', rings: [rect(180, 8)], area: 180*8, copies: 4},
      {key: 'cuadro', rings: [rect(40, 40)], area: 1600, copies: 8},
    ]};
  const P = setup(input);
  const out = optimize(P, {timeLimitMs: 1500, seed: 7});
  assert.equal(out.best.unplaced, 0);
  const m = check(input, out.best, `celda ${cell} sep ${spacing}`);
  console.log(`celda ${cell} sep ${spacing}: hojas ${out.best.sheets}, aprovechamiento ${(out.best.usage*100).toFixed(1)}%, evals ${out.evaluations}, gap ${m.minGap.toFixed(2)} borde ${m.minEdge.toFixed(2)}`);
}

// Piezas dentro de huecos: 2 marcos + cuadros pequeños deben caber en 1 hoja de 260×130 usando los huecos.
{
  const input = {sheet: {width: 260, height: 130}, spacing: 2, margin: 2, cell: 0.5, rotationStep: 0, maxSheets: 1,
    items: [{key: 'marco', rings: frame, area: 4400, copies: 2}, {key: 'cuadro', rings: [rect(40, 40)], area: 1600, copies: 8}]};
  const out = optimize(setup(input), {timeLimitMs: 1000, seed: 3});
  assert.equal(out.best.unplaced, 0, 'los cuadros deben entrar en los huecos');
  check(input, out.best, 'huecos');
  console.log('huecos: OK, 8 cuadros dentro de 2 marcos');
}

// Pieza mayor que la hoja: no se coloca, no se cuelga.
{
  const input = {sheet: {width: 100, height: 100}, spacing: 1, margin: 0, cell: 1, rotationStep: 90, items: [{key: 'g', rings: [rect(150, 20)], area: 3000, copies: 1}]};
  const r = evaluate(setup(input), [0], [0], {tryAll: true});
  assert.equal(r.unplaced, 1); assert.equal(r.sheets, 0);
  console.log('pieza grande: se informa sin colocar');
}
console.log('nest OK');
