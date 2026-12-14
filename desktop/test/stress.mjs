import {setup, optimize, rotatePoint, ringArea} from '../renderer/nest-core.js';
const segDist = (p, q, a, b) => { const d = (P, A, B) => { const vx = B[0]-A[0], vy = B[1]-A[1], L = vx*vx+vy*vy; let t = L ? ((P[0]-A[0])*vx+(P[1]-A[1])*vy)/L : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(P[0]-A[0]-t*vx, P[1]-A[1]-t*vy); }; const cr = (A,B,C) => (B[0]-A[0])*(C[1]-A[1])-(B[1]-A[1])*(C[0]-A[0]); if (cr(p,q,a)*cr(p,q,b) < 0 && cr(a,b,p)*cr(a,b,q) < 0) return 0; return Math.min(d(p,a,b), d(q,a,b), d(a,p,q), d(b,p,q)); };
let seed = 11; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const blob = () => { const n = 5 + Math.floor(rand()*8), R = 10 + rand()*40; return Array.from({length: n}, (_, k) => { const a = 2*Math.PI*k/n, r = R*(0.4+0.6*rand()); return [r*Math.cos(a), r*Math.sin(a)]; }); };
let worst = Infinity, worstEdge = Infinity;
for (let trial = 0; trial < 36; trial++) {
  const cell = [0.5, 1, 0.5][trial % 3], spacing = [0.3, 1, 1.7, 2, 3.3][trial % 5];
  const items = Array.from({length: 6}, (_, i) => { const r = blob(); return {key: 'k'+i, rings: [r], area: Math.abs(ringArea(r)), copies: 3}; });
  const input = {sheet: {width: 400, height: 400}, spacing, margin: 2, cell, rotationStep: 5, maxSheets: 4, items};
  const out = optimize(setup(input), {timeLimitMs: 600, seed: trial+1});
  const placed = out.best.placements.map((p) => ({s: p.sheet, r: items.find((i) => i.key === p.key).rings[0].map((q) => { const v = rotatePoint(q, p.deg); return [v[0]+p.x, v[1]+p.y]; })}));
  let g = Infinity, e = Infinity;
  for (const a of placed) for (const q of a.r) e = Math.min(e, q[0], q[1], 400-q[0], 400-q[1]);
  for (let a = 0; a < placed.length; a++) for (let b = a+1; b < placed.length; b++) if (placed[a].s === placed[b].s) { const A = placed[a].r, B = placed[b].r; for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) g = Math.min(g, segDist(A[i], A[(i+1)%A.length], B[j], B[(j+1)%B.length])); }
  worst = Math.min(worst, g / spacing); worstEdge = Math.min(worstEdge, e);
  console.log(`celda ${cell} sep ${spacing}: gap mín ${g.toFixed(3)} (x${(g/spacing).toFixed(2)}), borde ${e.toFixed(2)}, uso ${(out.best.usage*100).toFixed(0)}%, hojas ${out.best.sheets}, evals ${out.evaluations}`);
}
console.log('peor relación gap/sep', worst.toFixed(3), 'borde mín', worstEdge.toFixed(2));
if (worst < 1 - 1e-9 || worstEdge < 2 - 1e-9) { console.error('FALLA: separación o margen no garantizados'); process.exit(1); }
