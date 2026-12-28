/** Base para termos: se arma pieza por pieza desde arriba, nada choca, nada queda suelto y el termo asienta en 4 apoyos. */
import assert from 'node:assert/strict';
import {TERMOS, designBase, layCup, testStrip, platesToSvg, ringArea} from '../renderer/termo-base.js';
const inR = (r, x, y) => { let v = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) v = !v; return v; };
const solid = (p, u, v) => inR(p.rings[0], u, v) && !p.rings.slice(1).some((h) => inR(h, u, v));
const selfX = (r) => { const n = r.length, S = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) { if (!i && j === n - 1) continue; const a = r[i], b = r[i + 1], c = r[j], d = r[(j + 1) % n]; if (S(a, b, c) * S(a, b, d) < -1e-9 && S(c, d, a) * S(c, d, b) < -1e-9) return [a, c]; } return null; };
const minGap = (A, B) => { let m = 1e9; const seg = (p, a, b) => { const x = b[0] - a[0], y = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x * x + y * y || 1))); return Math.hypot(p[0] - a[0] - x * t, p[1] - a[1] - y * t); }; for (const [P, Q] of [[A, B], [B, A]]) for (const p of P) for (let i = 0; i < Q.length; i++) m = Math.min(m, seg(p, Q[i], Q[(i + 1) % Q.length])); return m; };
/** ¿Hay material de la pieza en el punto del taller (x, y, z)? */
const has = (p, x, y, z) => { const o = p.place(0, 0, 0), k = p.id.startsWith('placa') ? [x, y, z - o[2]] : p.id.startsWith('larg') ? [x, z, y - o[1]] : [y, z, x - o[0]]; return k[2] > 0.02 && k[2] < p.t - 0.02 && solid(p, k[0], k[1]); };
let n = 0;
for (const [id, c] of Object.entries(TERMOS)) for (const t of [2.8, 3, 5, 6]) for (const mount of [{mount: 'slots'}, {mount: 'grid', pitchX: 25, pitchY: 25}, {mount: 'grid', pitchX: 50, pitchY: 40}, {mount: 'none'}, {style: 'compact', top: 118, mount: 'none'}, {style: 'compact', top: 118, mount: 'slots'}, {style: 'compact', top: 118, mount: 'grid', pitchX: 25}]) {
  const b = designBase(c, {t, mark: 'B', ...mount}), small = mount.style === 'compact', tag = `${id} ${t} mm ${mount.style || ''} ${mount.mount}`; assert.deepEqual(b.errors, [], tag); n++;
  // Contornos sanos y puentes de material.
  for (const p of b.plates) { p.rings.forEach((r, i) => { const x = selfX(r); assert.ok(!x, `${tag} ${p.id}: contorno ${i} se cruza en ${JSON.stringify(x)}`); }); for (const h of p.rings.slice(1)) assert.ok(h.every((q) => inR(p.rings[0], ...q)), `${tag} ${p.id}: hueco fuera`); }
  const plate = b.plates.find((p) => p.id === 'placa') || {rings: []}; for (const p of b.plates) for (const q of p.labels.flat()) assert.ok(solid(p, ...q), `${tag} ${p.id}: marca fuera de la pieza`); for (let i = 0; i < plate.rings.length; i++) for (let j = i + 1; j < plate.rings.length; j++) assert.ok(minGap(plate.rings[i], plate.rings[j]) > 3, `${tag}: puente delgado en la placa (${minGap(plate.rings[i], plate.rings[j]).toFixed(1)})`);
  if (small) { // ni más ancha ni más larga que el termo; pocas piezas
    assert.equal(b.plates.length, mount.mount === 'none' ? 4 : 5, tag); assert.ok(b.info.base[0] < c.length && b.info.base[1] < Math.max(c.mouth, 80) + 8, `${tag}: ${b.info.base}`); const big = designBase(c, {t}); assert.ok(b.info.area < big.info.area * 0.5 && b.info.cut < big.info.cut * 0.5, `${tag}: ahorra`);
    // Media madera: en cada cruce las dos piezas conservan al menos 6 mm; el pie sostiene el peso por dentro de los apoyos.
    assert.ok(b.info.zr - b.info.zh > 6 && b.info.zh - b.info.zb > 6, tag); for (const p of b.plates.filter((q) => q.step === 3)) { let h = 0; for (let z = 0; z < 90; z += 0.25) if (solid(p, b.info.ys + t / 2, z)) h += 0.25; assert.ok(h > 6, `${tag} ${p.id}: cruce delgado ${h}`); let m = 0; for (let z = 0; z < 90; z += 0.25) if (solid(p, 0.01, z)) m += 0.25; assert.ok(m > 8.5, `${tag} ${p.id}: centro delgado ${m}`); }
  }
  if (mount.mount === 'grid' || (!small && mount.mount === 'none') || t === 5) continue;
  // ARMADO: cada pieza baja derecho. En cada columna, lo ya puesto debe quedar debajo de lo más bajo de la pieza nueva.
  const z1 = b.info.height, step = 0.5, sorted = [...b.plates].sort((a, q) => a.step - q.step), S = 0.75;
  const spans = (p, x, y) => { const s = []; let open = null; for (let z = step / 2; z < z1; z += step) { const v = has(p, x, y, z); if (v && open === null) open = z; if (!v && open !== null) { s.push([open, z - step]); open = null; } } if (open !== null) s.push([open, z1]); return s; };
  const cross = []; for (const r of b.info.ribs) for (let w = 0.1; w < t; w += S) for (let y = -b.info.half - 1; y <= b.info.half + 1; y += S) cross.push([r.x + w, y]); for (const s of [-b.info.ys - t, b.info.ys]) for (let w = 0.1; w < t; w += S) for (let x = b.info.ribs[0].x - 10; x < Math.max(b.info.ribs.at(-1).x + t, b.info.frontX) + 12; x += S) cross.push([x, s + w]);
  for (const [x, y] of cross) { let top = -1; for (const p of sorted) { const s = spans(p, x, y); if (!s.length) continue; assert.ok(s[0][0] >= top - 0.26, `${tag}: ${p.id} no baja, choca en x=${x.toFixed(1)} y=${y.toFixed(1)} (${s[0][0]} < ${top})`); top = Math.max(top, s.at(-1)[1]); } }
  // Nada suelto: cada costilla cruza los dos largueros y tiene pestañas en la placa; cada larguero también.
  const zt = b.info.zb - 0.6; for (const p of b.plates.filter((q) => q.step >= 2 && b.info.zb && (!small || q.step === 2))) { const u0 = Math.min(...p.rings[0].map((q) => q[0])), u1 = Math.max(...p.rings[0].map((q) => q[0])); let tabs = 0, on = false; for (let u = u0; u <= u1; u += 0.5) { const v = solid(p, u, zt); if (v && !on) tabs++; on = v; } assert.ok(tabs >= 2, `${tag} ${p.id}: ${tabs} pestañas`); }
  // TERMO: no muerde ninguna pieza, entra desde arriba y solo toca las costillas de apoyo.
  const cup = b.cup, top = new Map(); let seat = {};
  for (const r of b.info.ribs) { const p = b.plates.find((q) => q.n === r.n); let clear = 1e9, near = []; for (const x of [r.x + .05, r.x + t - .05]) { if (x > b.info.frontX - 0.4 || x < b.info.backX + 0.4) continue; for (let d = 95; d <= 180; d += 1) for (const s of [1, -1]) { const q = cup.cut(x, d * Math.PI / 180); let g = 0; while (g < 6 && !solid(p, s * (q[0] + g * Math.sin(d * Math.PI / 180)), q[1] + g * Math.cos(d * Math.PI / 180))) g += 0.05; clear = Math.min(clear, g); if (g < b.options.pad + 0.12) near.push(s * (180 - d)); } }
    if (r.kind === 'seat') { assert.ok(Math.abs(clear - 1) < 0.15, `${tag} costilla ${r.n}: el apoyo queda a ${clear.toFixed(2)} (tira de 1 mm)`); assert.ok(near.some((a) => a > 45) && near.some((a) => a < -45) && !near.some((a) => Math.abs(a) < 33), `${tag}: apoya a los dos lados y no en el fondo`); } else if (r.kind === 'mid') assert.ok(clear > 1.6, `${tag}: el refuerzo no toca (${clear.toFixed(2)})`); }
  for (const p of b.plates.filter((q) => q.step === 2)) for (let x = b.info.backX; x < b.info.frontX; x += 4) for (let d = 100; d <= 180; d += 2) for (const s of [1, -1]) { const q = cup.cut(x, d * Math.PI / 180); assert.ok(!has(p, x, s * q[0], q[1]), `${tag}: larguero toca el termo`); }
  // Topes: lo de abajo de la boca pega con el tope; arriba queda libre para el láser y para sacarlo.
  for (let d = 0; d <= 180; d += 2) { const m = cup.point(cup.L, d * Math.PI / 180); if (m[2] < b.info.lipTop) assert.ok(m[0] < b.info.frontX, tag); const f = cup.point(0, d * Math.PI / 180); assert.ok(small || f[0] > b.info.backX + 2, tag); }
  for (const p of b.plates.filter((q) => q.step === 3)) assert.ok(Math.max(...p.rings[0].map((q) => q[1])) < b.info.height - 14, `${tag} ${p.id}: nada tapa el lomo`);
}
// Lomo a la misma altura en los tres: no hay que reenfocar.
for (const c of Object.values(TERMOS)) { const k = layCup(c, 128), z = []; for (let s = 0.3; s <= 0.8; s += 0.05) z.push(k.point(k.L * s, 0)[2]); assert.ok(Math.max(...z) <= 128.01 && Math.min(...z) > 125, z.join()); }

// La probeta manda: con la holgura elegida, ranuras y cruces de la base miden lo mismo que esa ranura de la probeta.
for (const t of [2.75, 3, 5]) for (const [i, fit] of [[0, 0], [2, 0.2], [4, 0.4]]) {
  const w = (r, k) => Math.max(...r.map((q) => q[k])) - Math.min(...r.map((q) => q[k])), want = w(testStrip(t)[0].rings[1 + i], 0); assert.ok(Math.abs(want - t - fit) < 1e-9);
  for (const c of Object.values(TERMOS)) for (const x of [{mount: 'slots'}, {style: 'compact', top: 122, mount: 'slots'}]) { const b = designBase(c, {t, fit, ...x}); assert.deepEqual(b.errors, []);
    const pl = b.plates.find((p) => p.id === 'placa'); for (const r of pl.rings.slice(1 + b.info.screws)) { const m = Math.min(w(r, 0), w(r, 1)); assert.ok(Math.abs(m - want) < 1e-6 || Math.abs(m - want - t) < 1e-6, `ranura ${m} contra probeta ${want}`); }
    for (const p of b.plates.filter((q) => q.step >= 2)) { const r = p.rings[0], v = r.map((a, k) => [a, r[(k + 1) % r.length]]).filter(([a, q]) => Math.abs(a[0] - q[0]) < 1e-6 && Math.abs(a[1] - q[1]) > 4); assert.ok(v.some(([a]) => v.some(([q]) => Math.abs(q[0] - a[0] - want) < 1e-6)), `${p.id}: cruce distinto a la probeta`); } }
}
// Compacta: si el tornillo no cabe, lo dice.
{ const q = (x) => designBase(TERMOS.yeti20, {style: 'compact', top: 118, ...x}).errors.join(); assert.match(q({mount: 'grid', pitchX: 150}), /no|compacta/); assert.match(q({mount: 'four', dx: 150}), /como máximo/); assert.match(q({mount: 'four', dx: 10}), /encimados/); assert.equal(q({mount: 'four', dx: 60}), ''); assert.match(q({top: 95, mount: 'none'}), /sube la altura/); }
// Agujeros a medida: valida choques en vez de dar una base imposible.
assert.ok(designBase(TERMOS.yeti30, {mount: 'four', dx: 100, dy: 60}).errors.length); assert.equal(designBase(TERMOS.yeti30, {mount: 'four', dx: 150, dy: 160}).errors.length, 0); assert.equal(designBase(TERMOS.yeti30, {mount: 'four', dx: 250, dy: 100}).errors.length, 0); assert.ok(designBase(TERMOS.yeti30, {top: 105}).errors.length);
{ const g = designBase(TERMOS.yeti20, {mount: 'grid', pitchX: 50, pitchY: 50}).info; assert.equal(g.dx % 50, 0); assert.equal(g.dy % 50, 0); }
for (const p of testStrip(3)) assert.ok(!p.rings.some(selfX)); assert.match(platesToSvg(testStrip(3)), /mm"/);
// Kerf: por fuera crece y por dentro cierra, en todas las piezas. Si no se puede compensar, avisa en vez de callarse.
{ const fs = await import('node:fs'), vm = await import('node:vm'); const mod = {exports: {}}; vm.runInThisContext('(function(module,exports,window,self){' + fs.readFileSync(new URL('../renderer/vendor/clipper.js', import.meta.url), 'utf8') + '\n})')(mod, mod.exports, globalThis, globalThis); globalThis.ClipperLib ||= mod.exports;
  const {offsetRing} = await import('../renderer/design.js'), w = (r, k) => Math.max(...r.map((q) => q[k])) - Math.min(...r.map((q) => q[k])); let k = 0;
  for (const c of Object.values(TERMOS)) for (const p of [...designBase(c).plates, ...designBase(c, {style: 'compact', top: 118}).plates, ...testStrip(3)]) { p.rings.forEach((r, i) => { const o = offsetRing(r, (i ? -1 : 1) * 0.075); for (const a of [0, 1]) assert.ok(Math.abs(w(o, a) - w(r, a) - (i ? -0.15 : 0.15)) < 0.02, `${p.id} contorno ${i}`); k++; }); platesToSvg([p], {kerf: 0.15, offset: offsetRing}); }
  assert.ok(k > 120); assert.throws(() => platesToSvg(testStrip(3), {kerf: 0.15, offset: () => null}), /kerf/); }
console.log(`base para termo: ${n} diseños sin cruces; armado desde arriba, apoyos, topes y agujeros OK`);
