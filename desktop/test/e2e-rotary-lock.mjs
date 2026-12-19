// 2.0.3: con rotativo, «por partes» y «por zonas» se apagan y no se pueden activar; el grabado sale en una sola operación.
// Solo simulación: no abre el USB ni mueve la máquina.
import {launch, closeModals, sleep, results} from './e2e-lib.mjs';
const OUT = process.argv[2] || '/tmp/rl/out';
const R = results();
const {pc, cleanup} = await launch({out: OUT, ud: '/tmp/rl/ud', display: ':95', port: 9341});
const errors = []; pc.on('pageerror', (e) => errors.push(e.message));
try {
  await closeModals(pc);
  // Dos figuras negras separadas (logo a la izquierda, nombre a la derecha): en plano se parte el grabado.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120mm" height="30mm" viewBox="0 0 120 30">
    <rect x="0" y="0" width="20" height="30" fill="#000"/><rect x="100" y="0" width="20" height="30" fill="#000"/></svg>`;
  await pc.evaluate(async (svg) => {
    const L = window.__lznest; L.S.settings.split = false;
    await L.importFiles([{name: 'termo-logo-nombre.svg', kind: 'svg', text: svg}]);
  }, svg);
  for (let i = 0; i < 40 && await pc.evaluate(() => window.__lznest.S.nesting); i++) await sleep(250);
  await pc.evaluate(() => { const L = window.__lznest; L.S.sheet = 0; document.querySelector('.rtab[data-tab=blkLayers]').click(); L.view.redraw(); });
  await sleep(800);
  const ops = (board) => pc.evaluate(async (board) => {
    const L = window.__lznest, job = await L.buildJob({bed: {width: 400, height: 400}, mode: 'cut', origin: L.S.settings.rotary?.enabled ? 'current' : 'home', profile: {board, maxPower: 100}}).catch((e) => ({err: e.message}));
    return job.err ? {err: job.err, inst: L.S.instances.length} : {raster: job.operations.filter((o) => o.type === 'raster').map((o) => o.name)};
  }, board);
  const ui = () => pc.evaluate(() => { const L = window.__lznest, q = (id) => document.getElementById(id);
    return {parts: [q('engraveParts').checked, q('engraveParts').disabled], zones: [q('engraveZones').checked, q('engraveZones').disabled], note: !q('rotaryLockNote').hidden,
      saved: [L.S.settings.engraveParts !== false, L.S.settings.engraveZones !== false]}; });

  const flatM3 = await ops('M3'), flatM2 = await ops('M2');
  R.check('Plano M3: se graba por partes (más de una operación)', flatM3.raster?.length > 1, JSON.stringify(flatM3));
  R.check('Plano M2: se graba por zonas (más de una operación)', flatM2.raster?.length > 1, JSON.stringify(flatM2));
  const u0 = await ui();
  R.check('Plano: las dos opciones activas y editables', u0.parts.join() === 'true,false' && u0.zones.join() === 'true,false' && !u0.note, JSON.stringify(u0));

  // Activar rotativo (rodillos).
  await pc.evaluate(() => { const c = document.getElementById('rotaryOn'); c.checked = true; c.dispatchEvent(new Event('change')); });
  await sleep(800);
  const u1 = await ui();
  R.check('Rotativo: las dos opciones apagadas y bloqueadas, con aviso', u1.parts.join() === 'false,true' && u1.zones.join() === 'false,true' && u1.note, JSON.stringify(u1));
  R.check('Rotativo: lo guardado no se borra', u1.saved.join() === 'true,true');
  await closeModals(pc); await pc.evaluate(() => { const d = document.querySelector('#rotaryLockNote').closest('details'); d.open = true; document.querySelector('#rotaryLockNote').scrollIntoView({block: 'center'}); });
  await sleep(300); await pc.screenshot({path: `${OUT}/rotativo-bloqueo.png`});
  const rotM3 = await ops('M3'), rotM2 = await ops('M2');
  R.check('Rotativo M3: una sola operación de grabado, sin «parte»', rotM3.raster?.length === 1 && !/parte|zona/.test(rotM3.raster[0]), JSON.stringify(rotM3));
  R.check('Rotativo M2: una sola operación de grabado, sin «zona»', rotM2.raster?.length === 1 && !/parte|zona/.test(rotM2.raster[0]), JSON.stringify(rotM2));

  // Intentar activarlas a la fuerza (evento, paleta de comandos, mando remoto).
  await pc.evaluate(() => { for (const id of ['engraveParts', 'engraveZones']) { const c = document.getElementById(id); c.checked = true; c.dispatchEvent(new Event('change')); } });
  await sleep(300);
  const u2 = await ui();
  R.check('No se pueden volver a activar con el rotativo encendido', u2.parts[0] === false && u2.zones[0] === false, JSON.stringify(u2));
  const remote = await pc.evaluate(async () => { try { return await window.__lznest.runRemote({action: 'option', key: 'engraveParts', value: true}); } catch (e) { return {err: e.message}; } });
  R.check('El celular tampoco puede activarlas', !(remote && remote.ok), JSON.stringify(remote));
  const rot2 = await ops('M3');
  R.check('Sigue una sola operación tras los intentos', rot2.raster?.length === 1, JSON.stringify(rot2));

  // Regresar a plano: vuelven como estaban.
  await pc.evaluate(() => { const c = document.getElementById('rotaryOn'); c.checked = false; c.dispatchEvent(new Event('change')); });
  await sleep(800);
  const u3 = await ui(), back = await ops('M3');
  R.check('Al regresar a plano vuelven activas y editables', u3.parts.join() === 'true,false' && u3.zones.join() === 'true,false' && !u3.note, JSON.stringify(u3));
  R.check('En plano se vuelve a partir el grabado', back.raster?.length > 1, JSON.stringify(back));
  R.check('Sin errores de JavaScript', !errors.length, errors.join(' | '));
} catch (e) { R.check('Prueba completa', false, e.stack); }
finally { await cleanup(); R.done?.(); }
