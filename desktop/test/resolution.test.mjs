// Etapa 2 · resolución efectiva del grabado (predicción matemática contra los datos que se envían).
import assert from 'node:assert/strict';
import {effectiveStep, interleavePlan, motorUnits} from '../renderer/resolution.js';
import {interleave} from '../renderer/job-extra.js';

// Caso de regresión: unidad de motor 0.0254 mm, paso pedido 0.002 in (= 2 unidades).
for (const f of [1.0, 0.5]) {
  const e = effectiveStep({stepUnits: 2, factor: f});
  assert.equal(e.effectiveMm, 0.0508, `factor ${f}`); assert.equal(e.lpi, 500, `factor ${f}`); assert.equal(e.deviationPct, 0);
}
{
  const e = effectiveStep({stepUnits: 2, factor: 0.2});
  assert.equal(e.motorUnits, 1, 'mínimo una unidad'); assert.equal(e.effectiveMm, 0.127); assert.equal(e.lpi, 200);
  assert.equal(e.representable, false); assert.equal(e.deviationPct, 150);
}
// La fórmula coincide con lo que se manda: el paso del cable es motorUnits(paso, factor) (como rotaryStep en app.js).
assert.equal(motorUnits(2, 0.2), 1); assert.equal(motorUnits(4, 1.25), 5); assert.equal(motorUnits(3, 1), 3);
// Factor 1.25 con 0.003 in: 3·1.25 = 3.75 → 4 unidades → 3.2 unidades sobre el objeto (0.0813 mm, +6.7 %).
{ const e = effectiveStep({stepUnits: 3, factor: 1.25}); assert.equal(e.motorUnits, 4); assert.equal(e.effectiveMm, 0.0813); assert.equal(e.deviationPct, 6.7); }

// Pasadas intercaladas: posiciones efectivas.
{ const p = interleavePlan({motorStep: 6, passes: 3}); assert.deepEqual(p.passes.map((x) => x.shiftUnits), [0, 2, 4]); assert.equal(p.distinct, 3); assert.equal(p.repeated.length, 0); assert.ok(p.gains); }
{ // Paso 1 unidad: cualquier corrimiento cae en otra línea completa → no agrega resolución.
  const p = interleavePlan({motorStep: 1, passes: 2}); assert.deepEqual(p.fullLine, [2]); assert.equal(p.distinct, 1); assert.equal(p.gains, false); }
{ // Paso 2, 3 pasadas: corrimientos 0, 1, 1 → dos pasadas repiten la misma línea.
  const p = interleavePlan({motorStep: 2, passes: 3}); assert.deepEqual(p.passes.map((x) => x.shiftUnits), [0, 1, 1]); assert.deepEqual(p.repeated, [[2, 3]]); assert.equal(p.distinct, 2); }
// Coincide con lo que interleave() escribe en el trabajo.
{
  const job = {bed: {width: 400, height: 400}, operations: [{type: 'raster', name: 'G', speed: 200, passes: 3, raster: {x: 10, y: 10, step: 2, width: 100, height: 50, png: 'x'}}]};
  interleave(job, [{op: {interleave: true}}]);
  const shifts = job.operations.map((o) => Math.round((o.raster.y - 10) / 0.0254));
  assert.deepEqual(shifts, interleavePlan({motorStep: 2, passes: 3}).passes.map((x) => x.shiftUnits));
  assert.match(job.operations[2].name, /misma línea/);
}
// Nunca se suben pasadas ni potencia: el plan solo informa.
{ const p = interleavePlan({motorStep: 1, passes: 4}); assert.equal(p.passes.length, 4); }
console.log('resolución: caso 0.002 in × factores 1.00/0.50 → 0.0508 mm 500 lpi; 0.20 → 0.127 mm 200 lpi · intercalado OK');

// Perfiles de rotativo.
import {migrateRotary, switchAccessory, accessoryOf, rotaryChecks, chuckScale} from '../renderer/rotary-profiles.js';
{
  // Migración: solo el accesorio en uso conserva su factor; el otro empieza en 1 (no hereda una escala ajena).
  const old = {enabled: true, scale: 1.37, diameter: 75, type: 'rollers', chuckK: 0};
  const {rotary: r, backup, migrated} = migrateRotary(old);
  assert.ok(migrated); assert.deepEqual(backup, old); assert.equal(old.v, undefined, 'el original no se toca');
  assert.equal(r.profiles.rollers.scale, 1.37); assert.equal(r.profiles.chuck.scale, 1);
  assert.equal(r.scale, 1.37, 'los campos de siempre siguen ahí (versión anterior puede leerlos)');
  // Cambiar a mandril restaura los valores del mandril; volver a rodillos restaura los de rodillos.
  let step = switchAccessory(r, 'chuck', 3);
  assert.equal(accessoryOf(r), 'chuck'); assert.equal(r.scale, 1); assert.equal(step, null);
  r.diameter = 70; r.chuckK = 0.8 * 70; r.scale = 0.8;
  step = switchAccessory(r, 'rollers', 4);
  assert.equal(r.scale, 1.37); assert.equal(r.diameter, 75); assert.equal(step, 3, 'paso propio de rodillos');
  switchAccessory(r, 'flat', 3); assert.equal(r.enabled, false);
  step = switchAccessory(r, 'chuck', 2); assert.equal(r.scale, 0.8); assert.equal(r.diameter, 70); assert.equal(step, 4);
  // Mandril: el factor se recalcula con el diámetro calibrado.
  assert.equal(chuckScale(56, 80), 0.7);
  // Ya migrado: no se vuelve a migrar.
  assert.equal(migrateRotary(r).migrated, false);
}
{
  const r = migrateRotary({enabled: true, scale: 1, diameter: 70, type: 'rollers'}).rotary;
  const c = rotaryChecks(r, {height: 230, top: 0, bottom: 230}, {y: 0, height: 220});
  assert.ok(c.some((x) => x.level === 'error' && /encimaría/.test(x.text)));
  assert.ok(c.some((x) => /calibración/.test(x.text)));
  assert.ok(c.some((x) => /bordes/.test(x.text)));
  assert.ok(rotaryChecks(r, {height: 50}, {y: 0, height: 220}, 'home').some((x) => /Posición actual/.test(x.text)));
}
console.log('perfiles de rotativo: migración sin heredar escala, cambio de accesorio y revisiones OK');
