import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {importSVG} from '../renderer/lib/svg-import.js';
import {defaultPlan, analyzePlan, buildJobV2} from '../renderer/lib/job-ops.js';
import {splitDesign, bedDesign, identityPlacement, instanceBounds} from '../renderer/parts.js';
import {setup, optimize} from '../renderer/nest-core.js';
const {DOMParser} = new JSDOM('').window;

// Tres piezas: un marco con hueco y una isla adentro (pieza aparte), un círculo con grabado azul, un cuadro.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300mm" height="200mm" viewBox="0 0 300 200">
 <path d="M10 10H110V110H10Z M30 30V90H90V30Z" fill="none" stroke="#ff0000" stroke-width="0.1"/>
 <rect x="45" y="45" width="30" height="30" fill="none" stroke="#ff0000" stroke-width="0.1"/>
 <circle cx="200" cy="60" r="40" fill="none" stroke="#ff0000" stroke-width="0.1"/>
 <path d="M185 60H215" fill="none" stroke="#0000ff" stroke-width="0.3"/>
 <rect x="150" y="130" width="50" height="50" fill="none" stroke="#ff0000" stroke-width="0.1"/>
</svg>`;
const design = importSVG(svg, {DOMParser, name: 'prueba.svg'});
const parts = splitDesign(design);
assert.equal(parts.length, 4, 'marco, isla, círculo y cuadro');
const marco = parts.find((p) => Math.abs(p.width - 100) < 0.5);
assert.equal(marco.rings.length, 2, 'el marco conserva su hueco');
assert.ok(Math.abs(marco.area - (100 * 100 - 60 * 60)) < 1, 'área de material del marco');
const circulo = parts.find((p) => Math.abs(p.width - 80) < 0.5);
assert.ok(circulo.elements.some((e) => e.stroke?.color === '#0000ff'), 'el grabado viaja con su pieza');
assert.equal(splitDesign(design, {split: false}).length, 1);

// Acomodo + trabajo para el conector.
const map = new Map(parts.map((p, i) => [String(i), p]));
const input = {sheet: {width: 400, height: 400}, spacing: 2, margin: 3, cell: 0.5, rotationStep: 90, maxSheets: 1,
  items: parts.map((p, i) => ({key: String(i), rings: p.rings, area: p.area, copies: 2}))};
const {best} = optimize(setup(input), {timeLimitMs: 800});
assert.equal(best.unplaced, 0);
const instances = best.placements.map((p) => ({part: p.key, x: p.x, y: p.y, rot: p.deg}));
for (const inst of instances) { const b = instanceBounds(map.get(inst.part), inst); assert.ok(b.x >= 3 - 1e-6 && b.y >= 3 - 1e-6 && b.x + b.width <= 397 + 1e-6 && b.y + b.height <= 397 + 1e-6, 'dentro de la hoja con margen'); }
const bed = {width: 400, height: 400};
const merged = bedDesign(map, instances, {offset: [0, 0], name: 'Prueba'});
const plan = defaultPlan(merged);
assert.deepEqual(plan.operations.map((o) => o.type), ['engrave', 'cut']);
const analysis = analyzePlan(merged, identityPlacement(merged), plan, bed);
assert.deepEqual(analysis.problems, []);
const cut = analysis.ops.find((o) => o.op.type === 'cut');
// 8 piezas, el marco tiene 2 contornos → 10 anillos de corte.
assert.equal(cut.data.paths.filter((p) => p.closed).length, 10);
// Huecos primero: cada hueco se corta antes que su exterior.
const job = await buildJobV2({design: merged, placement: identityPlacement(merged), plan, bed, name: 'Prueba'}, analysis, new Map());
assert.equal(job.protocol, 'lz-k40-m2/v2');
assert.equal(job.operations.length, 2);
assert.ok(job.operations[1].pauseBefore, 'M2: pausa antes del corte para cambiar la perilla');
for (const op of job.operations) for (const p of op.paths) for (const q of p.points) assert.ok(q[0] >= 0 && q[1] >= 0 && q[0] <= 400 && q[1] <= 400);
// Desplazamiento de hoja: la hoja empieza en (50, 20) de la cama.
const shifted = bedDesign(map, instances, {offset: [50, 20]});
assert.ok(Math.abs(shifted.bbox.x - merged.bbox.x - 50) < 1e-6 && Math.abs(shifted.bbox.y - merged.bbox.y - 20) < 1e-6);
console.log('parts OK:', parts.length, 'piezas,', job.operations.map((o) => `${o.name} ${o.paths.length}`).join(', '));
