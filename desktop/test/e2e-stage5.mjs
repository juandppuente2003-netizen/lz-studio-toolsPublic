// Etapa 5 de punta a punta: 24 rectángulos, piezas fijas con comparación antes de aceptar, retazo irregular, consumo único,
// búsqueda cancelable con la interfaz fluida. Sin USB.
import {launch, closeModals, sleep, results} from './e2e-lib.mjs';
const OUT = process.argv[2] || '/tmp/s5/out';
const R = results();
const {pc, cleanup} = await launch({out: OUT, ud: '/tmp/s5/ud'});
const errors = []; pc.on('pageerror', (e) => errors.push(e.message));
const nest = async () => { await pc.evaluate(() => window.__lznest.startNesting()); await pc.waitForFunction(() => !window.__lznest.S.nesting, null, {timeout: 40000}); await sleep(400); };
try {
  await closeModals(pc);
  const rect = `<svg xmlns="http://www.w3.org/2000/svg" width="80mm" height="40mm" viewBox="0 0 80 40"><rect x="0" y="0" width="80" height="40" fill="none" stroke="#ff0000" stroke-width="0.1"/></svg>`;
  await pc.evaluate(async (svg) => {
    const L = window.__lznest, s = L.S.settings;
    Object.assign(s.sheet, {width: 400, height: 400, x: 0, y: 0}); s.margin = 3; s.spacing = 2; s.rotation = 90; s.precision = 0.5; s.multiSheet = false; s.time = 5; s.earlyStop = true; s.earlyStopSec = 2;
    for (const [id, v] of [['margin', 3], ['spacing', 2], ['rotation', 90], ['precision', 0.5], ['nestTime', 5]]) { const e = document.getElementById(id); if (e) e.value = String(v); }
    document.getElementById('multiSheet').checked = false;
    await L.importFiles([{name: 'rect-80x40.svg', kind: 'svg', text: svg}]);
  }, rect);
  await pc.waitForFunction(() => !window.__lznest.S.nesting, null, {timeout: 60000}); await sleep(500); await closeModals(pc);
  await pc.evaluate(() => { const L = window.__lznest, p = L.S.parts.at(-1); for (const i of L.S.instances) i.sheet = -1; for (let i = 0; i < 23; i++) L.S.instances.push({id: 'r' + i, part: p.id, x: 0, y: 0, rot: 0, sheet: -1}); });
  await nest();
  const res24 = await pc.evaluate(() => ({placed: window.__lznest.S.instances.filter((i) => i.sheet >= 0).length, text: document.querySelector('#nestResult').innerText}));
  R.check('24 rectángulos de 80 × 40 caben en 400 × 400', res24.placed === 24, `${res24.placed}/24`);
  R.check('Distingue % de la hoja completa (48%) y de la franja usada', /hoja completa:\s*48%/i.test(res24.text) && /franja usada:\s*\d+%/i.test(res24.text), res24.text.replace(/\n/g, ' · '));
  R.check('Sin piezas encimadas', await pc.evaluate(() => window.__lznest.problems().size === 0));
  await closeModals(pc);
  await pc.screenshot({path: `${OUT}/pc-24-rectangulos.png`});
  // Fijar dos piezas y volver a acomodar: se compara antes de cambiar.
  const locked = await pc.evaluate(() => { const L = window.__lznest, on = L.S.instances.filter((i) => i.sheet >= 0).slice(0, 2); L.S.selection.clear(); for (const i of on) L.S.selection.add(i.id); L.toggleLock(true); return on.map((i) => ({id: i.id, x: i.x, y: i.y, rot: i.rot})); });
  await sleep(400); await closeModals(pc);
  const prev = await pc.evaluate(() => window.__lznest.S.instances.map((i) => [i.id, i.x, i.y, i.rot, i.sheet]));
  await pc.evaluate(() => window.__lznest.startNesting());
  await pc.waitForFunction(() => document.querySelector('#modal').open && /Comparar acomodos/.test(document.querySelector('#modalTitle').textContent), null, {timeout: 40000});
  await sleep(500);
  const rows = await pc.evaluate(() => [...document.querySelectorAll('#modal table tr')].map((tr) => tr.innerText.replace(/\s+/g, ' ')));
  R.check('Muestra la comparación: anterior y alternativas', rows.length >= 3 && /Anterior/.test(rows[1]), rows.slice(0, 3).join(' | '));
  const same = await pc.evaluate((p) => JSON.stringify(window.__lznest.S.instances.map((i) => [i.id, i.x, i.y, i.rot, i.sheet])) === JSON.stringify(p), prev);
  R.check('Mientras compara, el acomodo anterior no cambia', same);
  await pc.screenshot({path: `${OUT}/pc-comparar-acomodos.png`});
  await pc.evaluate(() => [...document.querySelector('#modalActions').children].find((b) => b.value === 'no').click());
  await sleep(600);
  R.check('«Conservar el anterior» deja todo igual', await pc.evaluate((p) => JSON.stringify(window.__lznest.S.instances.map((i) => [i.id, i.x, i.y, i.rot, i.sheet])) === JSON.stringify(p), prev));
  await pc.evaluate(() => window.__lznest.startNesting());
  await pc.waitForFunction(() => document.querySelector('#modal').open && /Comparar acomodos/.test(document.querySelector('#modalTitle').textContent), null, {timeout: 40000});
  await pc.evaluate(() => [...document.querySelector('#modalActions').children].find((b) => b.value === 'yes').click());
  await sleep(800);
  const after = await pc.evaluate((ids) => ids.map((id) => window.__lznest.S.instances.find((i) => i.id === id)), locked.map((l) => l.id));
  R.check('Al aceptar, las piezas fijas no se movieron', after.every((a, k) => a.x === locked[k].x && a.y === locked[k].y && a.rot === locked[k].rot && a.locked));
  R.check('Al aceptar, el resto quedó sin encimarse con las fijas', await pc.evaluate(() => window.__lznest.problems().size === 0));
  // Retazo en L con una zona inútil.
  const oc = await pc.evaluate(() => { const L = window.__lznest; const o = L.offcuts.add({material: 'mdf3', materialName: 'MDF 3 mm', thickness: 3, outline: [[0, 0], [300, 0], [300, 120], [140, 120], [140, 260], [0, 260]], unusable: [[[20, 20], [80, 20], [80, 70], [20, 70]]], location: 'Rack 2'}); L.useOffcut(o); L.S.instances = L.S.instances.filter((i) => !i.locked); for (const i of L.S.instances) { i.sheet = -1; } return o.id; });
  await sleep(400); await closeModals(pc);
  await nest(); await closeModals(pc);
  const ocRes = await pc.evaluate(() => ({placed: window.__lznest.S.instances.filter((i) => i.sheet >= 0).length, bad: window.__lznest.problems().size}));
  R.check('Retazo irregular: piezas dentro del contorno y fuera de la zona inútil', ocRes.placed > 0 && ocRes.bad === 0, `${ocRes.placed} colocadas, ${ocRes.bad} con problema`);
  await pc.screenshot({path: `${OUT}/pc-retazo-irregular.png`});
  await pc.evaluate(() => { document.querySelector('#btnOffcuts').click(); }); await sleep(800);
  await pc.screenshot({path: `${OUT}/pc-biblioteca-retazos.png`});
  await pc.evaluate(() => [...document.querySelector('#modalActions').children][0].click()); await sleep(300);
  // Consumo tras un corte real: se confirma y se descuenta una sola vez.
  await pc.evaluate(() => { window.__lznest.offcutAfterJob('completed'); }); await pc.waitForFunction(() => document.querySelector('#modal').open, null, {timeout: 10000}); await sleep(300);
  await pc.evaluate(() => [...document.querySelector('#modalActions').children].find((b) => b.value === 'yes').click()); await sleep(400);
  const st1 = await pc.evaluate((id) => window.__lznest.offcuts.get(id).status, oc);
  const again = await pc.evaluate((id) => window.__lznest.offcuts.consume(id, 'otro'), oc);
  R.check('Consumo confirmado una sola vez', st1 === 'usado' && again === false, `${st1}, segundo intento: ${again}`);
  // Búsqueda cancelable y la interfaz sigue respondiendo.
  await pc.evaluate(() => { const L = window.__lznest; L.S.settings.time = 60; L.S.settings.earlyStop = false; document.getElementById('nestTime').value = '60'; document.getElementById('earlyStop').checked = false; for (const i of L.S.instances) i.sheet = -1; L.startNesting(); });
  await sleep(1500);
  const lat = await pc.evaluate(async () => { const t = performance.now(); await new Promise((r) => requestAnimationFrame(() => r())); return performance.now() - t; });
  const t0 = Date.now(); await pc.evaluate(() => document.querySelector('#btnStopNest').click());
  await pc.waitForFunction(() => !window.__lznest.S.nesting, null, {timeout: 10000}); const stopMs = Date.now() - t0;
  await sleep(500); await closeModals(pc);
  R.check('La búsqueda se cancela y la interfaz responde', stopMs < 3000 && lat < 200, `cuadro en ${lat.toFixed(0)} ms, detenida en ${stopMs} ms`);
  R.check('Sin errores de JavaScript', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) { console.error(e); R.check('sin errores', false, e.message); }
finally { console.log(JSON.stringify(R.list.filter((x) => !x.ok))); cleanup(); process.exit(0); }
