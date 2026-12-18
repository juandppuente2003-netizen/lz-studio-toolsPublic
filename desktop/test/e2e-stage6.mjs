// Etapa 6 de punta a punta: pedido de 100 parches con nombres distintos desde CSV, cotización, una hoja interrumpida,
// dos piezas rechazadas y su reposición. Los cortes se registran como si terminaran (sin USB ni máquina).
import {launch, closeModals, sleep, results} from './e2e-lib.mjs';
import {readFileSync} from 'node:fs';
const OUT = process.argv[2] || '/tmp/s6/out';
const R = results();
const {pc, cleanup} = await launch({out: OUT, ud: '/tmp/s6/ud'});
const errors = []; pc.on('pageerror', (e) => errors.push(e.message));
const modalOpen = (re) => pc.waitForFunction((src) => document.querySelector('#modal').open && new RegExp(src).test(document.querySelector('#modalTitle').textContent), re.source, {timeout: 120000});
const click = (value) => pc.evaluate((v) => [...document.querySelector('#modalActions').children].find((b) => b.value === v).click(), value);
try {
  await closeModals(pc);
  await pc.evaluate(async (svg) => { const L = window.__lznest; L.S.settings.multiSheet = true; document.getElementById('multiSheet').checked = true; L.S.settings.time = 5; document.getElementById('nestTime').value = '5'; L.S.settings.earlyStop = true; await L.importFiles([{name: 'parche-ovalo.svg', kind: 'svg', text: svg}]); }, readFileSync('/tmp/s1/parche.svg', 'utf8'));
  await pc.waitForFunction(() => !window.__lznest.S.nesting, null, {timeout: 60000}); await sleep(500); await closeModals(pc);
  await pc.evaluate(() => { const L = window.__lznest, i = L.S.instances.find((x) => x.sheet >= 0); L.S.selection.clear(); L.S.selection.add(i.id); const m = L.S.settings.materials.find((x) => x.id === L.S.settings.material) || L.S.settings.materials[0]; m.price = 160; L.S.settings.rate = 60; });
  await pc.evaluate(() => { window.__lznest.seriesDialog(); });
  await modalOpen(/Producción en serie/);
  const names = ['José', 'María', 'Iñaki', 'Ángel', 'Sofía', 'Renée', 'Lucía', 'Andrés', 'Zoë', 'Ñoño'];
  const csv = 'Folio;Nombre;Cantidad\n' + Array.from({length: 100}, (_, i) => `${String(i + 1).padStart(3, '0')};${names[i % 10]} ${Math.floor(i / 10) + 1};1`).join('\n') + '\n045;Sofía 5;1\n';
  await pc.evaluate((t) => { const ta = [...document.querySelectorAll('#modal textarea')].at(-1); ta.value = t; ta.dispatchEvent(new Event('input')); }, csv);
  await sleep(800);
  const info = await pc.evaluate(() => [...document.querySelectorAll('#modal .note')].map((n) => n.textContent).find((t) => /filas/.test(t)) || '');
  R.check('CSV: 101 filas, una repetida que se omite, 100 piezas', /101 filas/.test(info) && /1 repetidas/.test(info) && /100 piezas/.test(info), info);
  R.check('Conserva acentos y ceros iniciales en la vista previa', await pc.evaluate(() => /001.*José 1/.test(document.querySelector('#modal table.samples').innerText.replace(/\s+/g, ' '))));
  await pc.screenshot({path: `${OUT}/pc-serie-datos.png`});
  await click('yes');
  await modalOpen(/Cotización/);
  await sleep(800);
  const placed = await pc.evaluate(() => { const L = window.__lznest; return {placed: L.S.instances.filter((i) => i.runPiece && i.sheet >= 0).length, sheets: new Set(L.S.instances.filter((i) => i.runPiece && i.sheet >= 0).map((i) => i.sheet)).size, names: new Set(L.S.instances.filter((i) => i.runPiece).map((i) => L.S.parts.find((p) => p.id === i.part).name)).size, bad: L.problems().size}; });
  R.check('100 piezas con nombres distintos, acomodadas sin encimarse', placed.placed === 100 && placed.names === 100 && placed.bad === 0, JSON.stringify(placed));
  // Margen sobre venta 40 %, IVA 16 %.
  await pc.evaluate(() => { const sels = [...document.querySelectorAll('#modal select')]; sels[1].value = 'margin'; sels[1].dispatchEvent(new Event('change')); const nums = [...document.querySelectorAll('#modal input[type=number]')]; nums[0].value = '40'; nums[0].dispatchEvent(new Event('input')); });
  await sleep(400);
  const q = await pc.evaluate(() => Object.fromEntries([...document.querySelectorAll('#modal .series-out .kv')].map((d) => [d.children[0].textContent, d.children[1].textContent])));
  R.check('Cotización: costo, precio, utilidad y margen final 40 %', /40(\.0)?%/.test(q['Utilidad · margen final'] || ''), JSON.stringify(q));
  await pc.screenshot({path: `${OUT}/pc-serie-cotizacion.png`});
  await click('yes'); await sleep(1500); await closeModals(pc);
  const run0 = await pc.evaluate(() => { const r = window.__lznest.activeRun(); return {order: r.order, total: r.price?.total, sheets: Object.keys(r.sheets).length}; });
  R.check('Se crea el pedido con el precio de la corrida', !!run0.order && run0.total > 0, JSON.stringify(run0));
  // Cortes (registrados como reales): hoja 1 completa; hoja 2 interrumpida y luego terminada; las demás completas.
  const sheets = await pc.evaluate(() => Object.keys(window.__lznest.activeRun().sheets).map(Number).sort((a, b) => a - b));
  const done = (k, result, seconds) => pc.evaluate(([k, result, seconds]) => window.__lznest.seriesAfterJob({result, seconds, estimated: 0, simulation: false, meta: {sheet: k}}), [k, result, seconds]);
  await done(sheets[0], 'completed', 1200); await sleep(5);
  await done(sheets[1], 'cancelled', 400);
  const mid = await pc.evaluate(() => { const r = window.__lznest.activeRun(); return r.pieces.filter((p) => p.status === 'pendiente').length; });
  await sleep(5); await done(sheets[1], 'completed', 800);
  for (const k of sheets.slice(2)) { await sleep(5); await done(k, 'completed', 1100); }
  const s1 = await pc.evaluate(() => { const r = window.__lznest.activeRun(); return {good: r.pieces.filter((p) => p.status === 'terminada').length, consumed: r.consumption.length, sheets: Object.keys(r.sheets).length}; });
  R.check('Hoja interrumpida: sus piezas quedan pendientes y al terminarla se completan; material de cada hoja una vez', mid > 0 && s1.good === 100 && s1.consumed === s1.sheets, `pendientes tras interrupción ${mid} · ${JSON.stringify(s1)}`);
  // Rechazo de dos piezas y reposición en hoja nueva.
  await pc.evaluate(() => { window.__lznest.seriesTrackDialog(); });
  await modalOpen(/Producción ·/); await sleep(500);
  await pc.screenshot({path: `${OUT}/pc-serie-seguimiento.png`});
  await pc.evaluate(() => { const cs = [...document.querySelectorAll('#modal input[type=checkbox]')].filter((c) => !c.disabled).slice(0, 2); for (const c of cs) c.checked = true; document.querySelector('#modal input[type=text]').value = 'quemado'; });
  await click('reject');
  await pc.waitForFunction(() => window.__lznest.activeRun().pieces.filter((p) => p.repeatOf && p.sheet != null).length === 2, null, {timeout: 60000}); await sleep(800); await closeModals(pc);
  const repSheet = await pc.evaluate(() => { const r = window.__lznest.activeRun(); const reps = r.pieces.filter((p) => p.repeatOf); return {sheets: [...new Set(reps.map((p) => p.sheet))], cutSheets: Object.entries(r.sheets).filter(([, s]) => s.consumed).map(([k]) => Number(k))}; });
  R.check('Las reposiciones van a una hoja nueva (no a las ya cortadas)', repSheet.sheets.length === 1 && !repSheet.cutSheets.includes(repSheet.sheets[0]), JSON.stringify(repSheet));
  await done(repSheet.sheets[0], 'completed', 90);
  const fin = await pc.evaluate(() => { const L = window.__lznest, r = L.activeRun(), o = null; return {good: r.pieces.filter((p) => p.status === 'terminada').length, rejected: r.pieces.filter((p) => p.status === 'rechazada').length, ordered: r.pieces.filter((p) => !p.repeatOf).length, consumption: r.consumption.length, replacementCost: r.replacementCost, charged: r.price.total, hist: JSON.parse(localStorage.getItem('lznest-history-v1') || '[]').length}; });
  R.check('Cantidades: 100 pedidas, 100 buenas, 2 rechazadas', fin.ordered === 100 && fin.good === 100 && fin.rejected === 2, JSON.stringify(fin));
  R.check('Reposición: un consumo más como costo aparte; el cobro al cliente no cambia', fin.consumption === s1.consumed + 1 && fin.replacementCost >= 0 && fin.charged === run0.total, `consumos ${fin.consumption} · reposición $${fin.replacementCost} · cobro $${fin.charged}`);
  const order = await pc.evaluate((n) => { return window.__lznest ? null : null; }, run0.order);
  R.check('Sin errores de JavaScript', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) { console.error(e); R.check('sin errores', false, e.message); }
finally { console.log(JSON.stringify(R.list.filter((x) => !x.ok))); cleanup(); process.exit(0); }
