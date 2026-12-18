// Etapa 2 de punta a punta: perfiles de rotativo, migración, paso efectivo y avisos. Sin USB.
import {launch, closeModals, importSvg, sleep, results} from './e2e-lib.mjs';
const OUT = process.argv[2] || '/tmp/s2/out';
const R = results();
const {pc, cleanup} = await launch({out: OUT, ud: '/tmp/s2/ud'});
try {
  await closeModals(pc);
  // Migración: ajustes de 1.29 con rodillos calibrados a 1.37.
  const migrated = await pc.evaluate(() => { const r = window.__lznest.S.settings.rotary; return {v: r.v, rollers: r.profiles?.rollers?.scale, chuck: r.profiles?.chuck?.scale, backup: !!window.__lznest.S.settings.rotaryBackupV1}; });
  R.check('Perfil nuevo: ajustes con perfiles por accesorio', migrated.v === 2 && migrated.rollers === 1 && migrated.chuck === 1, JSON.stringify(migrated));
  // Ajustes de 1.29 (rodillos calibrados a 1.37): al abrir se migran con copia de respaldo y el mandril no hereda 1.37.
  await pc.evaluate(() => { const k = Object.keys(localStorage).find((x) => /settings/i.test(x) && /lz/i.test(x)); const v = JSON.parse(localStorage.getItem(k)); v.rotary = {enabled: false, scale: 1.37, diameter: 80, type: 'rollers', chuckK: 0}; delete v.rotaryBackupV1; localStorage.setItem(k, JSON.stringify(v)); });
  await pc.reload(); await pc.waitForFunction(() => window.__lznest?.S, null, {timeout: 30000}); await sleep(1200); await closeModals(pc);
  const mig = await pc.evaluate(() => { const S = window.__lznest.S.settings; return {v: S.rotary.v, rollers: S.rotary.profiles?.rollers?.scale, chuck: S.rotary.profiles?.chuck?.scale, backup: S.rotaryBackupV1?.scale}; });
  R.check('Migración desde 1.29: copia de respaldo y sin heredar escala ajena', mig.v === 2 && mig.rollers === 1.37 && mig.chuck === 1 && mig.backup === 1.37, JSON.stringify(mig));
  // Termo: diseño de 60 × 40 mm.
  await importSvg(pc, 'termo.svg', `<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="40mm" viewBox="0 0 60 40"><rect x="2" y="2" width="56" height="36" fill="#000"/><rect x="0.5" y="0.5" width="59" height="39" fill="none" stroke="#0000ff" stroke-width="0.2"/></svg>`);
  await pc.evaluate(() => window.__lznest.startNesting());
  await pc.waitForFunction(() => !window.__lznest.S.nesting && window.__lznest.S.instances.some((i) => i.sheet >= 0), null, {timeout: 60000});
  // Rodillos, factor 0.2, paso 0.002 in.
  await closeModals(pc);
  await pc.evaluate(() => { document.querySelector('#rotaryDlg').showModal(); const on = document.querySelector('#rotaryOn'); on.checked = true; on.dispatchEvent(new Event('change')); });
  await sleep(300);
  await pc.evaluate(() => { const L = window.__lznest, op = L.S.plan.operations.find((o) => o.type === 'raster'); op.step = 2; op.enabled = true; const sc = document.querySelector('#rotaryScale'); sc.value = '0.2'; sc.dispatchEvent(new Event('change')); const d = document.querySelector('#rotaryDiameter'); d.value = '75'; d.dispatchEvent(new Event('change')); });
  await sleep(600);
  const info = await pc.$eval('#rotaryStepInfo', (e) => e.textContent);
  R.check('Factor 0.20 y 0.002 in → efectivo 0.127 mm, 200 líneas/pulgada', /0\.127 mm/.test(info) && /200 líneas/.test(info), info);
  await pc.screenshot({path: `${OUT}/pc-rotativo-dialogo.png`});
  // El paso que viaja al conector es 1 unidad (mínimo).
  const wire = await pc.evaluate(async () => { const L = window.__lznest; const job = await L.buildJob({bed: {width: 400, height: 400}, mode: 'cut', origin: 'current', profile: {board: 'M2', maxPower: 100}}); return job.operations.filter((o) => o.type === 'raster').map((o) => o.raster.step); });
  R.check('Paso enviado al conector = 1 unidad de motor (coincide con la predicción)', wire.length && wire.every((x) => x === 1), JSON.stringify(wire));
  // Cambiar a mandril restaura sus propios valores (factor 1, sin diámetro); volver a rodillos restaura 0.2 y Ø 75.
  await pc.evaluate(() => { const t = document.querySelector('#rotaryType'); t.value = 'chuck'; t.dispatchEvent(new Event('change')); });
  await sleep(300);
  const ch = await pc.evaluate(() => ({s: window.__lznest.S.settings.rotary.scale, d: window.__lznest.S.settings.rotary.diameter}));
  await pc.evaluate(() => { const t = document.querySelector('#rotaryType'); t.value = 'rollers'; t.dispatchEvent(new Event('change')); });
  await sleep(300);
  const ro = await pc.evaluate(() => ({s: window.__lznest.S.settings.rotary.scale, d: window.__lznest.S.settings.rotary.diameter}));
  R.check('Cambiar de accesorio restaura los valores propios de cada uno', ch.s === 1 && ch.d === 0 && ro.s === 0.2 && ro.d === 75, `mandril ${JSON.stringify(ch)} · rodillos ${JSON.stringify(ro)}`);
  await pc.evaluate(() => document.querySelector('#rotaryDlg').close());
  // Diálogo de grabado con la ampliación de líneas e intercalado de 3 pasadas.
  await closeModals(pc);
  await pc.evaluate(() => { const L = window.__lznest, op = L.S.plan.operations.find((o) => o.type === 'raster'); op.passes = 3; op.interleave = true; const sc = document.querySelector('#rotaryScale'); sc.value = '1'; sc.dispatchEvent(new Event('change')); document.querySelector('#btnEngraveSettings').click(); });
  await sleep(600);
  const eng = await pc.$eval('#engStepReal', (e) => e.textContent);
  R.check('Paso 2, 3 pasadas intercaladas: avisa que dos caen en la misma línea', /misma línea/.test(eng), eng);
  await pc.screenshot({path: `${OUT}/pc-grabado-lupa.png`});
  await pc.evaluate(() => document.querySelector('#engraveDlg').close());
  // La confirmación de envío incluye los avisos.
  const warn = await pc.evaluate(() => { const L = window.__lznest; return [...document.querySelectorAll('#rotaryChecks li')].map((l) => l.textContent); });
  R.check('Revisiones del rotativo visibles (calibración pendiente)', warn.some((t) => /calibración/.test(t)), warn.join(' | '));
} catch (e) { console.error(e); R.check('sin errores', false, e.message); }
finally { console.log(JSON.stringify(R.list)); cleanup(); process.exit(0); }
