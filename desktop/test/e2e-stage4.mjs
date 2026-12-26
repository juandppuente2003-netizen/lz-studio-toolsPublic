// Etapa 4 de punta a punta: revisión del diseño, corrección con confirmación y deshacer, unificar cortes, calor relativo.
import {launch, closeModals, sleep, results} from './e2e-lib.mjs';
const OUT = process.argv[2] || '/tmp/s4/out';
const R = results();
const {pc, cleanup} = await launch({out: OUT, ud: '/tmp/s4/ud'});
const errors = []; pc.on('pageerror', (e) => errors.push(e.message));
try {
  await closeModals(pc);
  // Pieza con problemas: rectángulo de corte repetido, contorno casi cerrado, trazo degenerado y un hueco de 0.2 mm.
  const bad = `<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="40mm" viewBox="0 0 40 40">
    <rect x="0" y="0" width="40" height="40" fill="none" stroke="#ff0000" stroke-width="0.1"/>
    <rect x="0" y="0" width="40" height="40" fill="none" stroke="#ff0000" stroke-width="0.1"/>
    <path d="M10 10 L20 10 L20 20 L10 20 L10.3 10" fill="none" stroke="#ff0000" stroke-width="0.1"/>
    <path d="M30 30 L30.01 30" fill="none" stroke="#ff0000" stroke-width="0.1"/>
    <rect x="30" y="5" width="0.2" height="0.2" fill="none" stroke="#ff0000" stroke-width="0.05"/>
    <path d="M5 35 L35 35" fill="none" stroke="#0000ff" stroke-width="0.1"/>
  </svg>`;
  const sq = `<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="40mm" viewBox="0 0 40 40"><rect x="0" y="0" width="40" height="40" fill="none" stroke="#ff0000" stroke-width="0.1"/></svg>`;
  await pc.evaluate(async ([bad, sq]) => {
    const L = window.__lznest; L.S.settings.split = false; L.S.settings.kerf = 0.2; L.S.settings.tabs = {...L.S.settings.tabs, enabled: false};
    await L.importFiles([{name: 'parche-con-problemas.svg', kind: 'svg', text: bad}, {name: 'cuadro.svg', kind: 'svg', text: sq}]);
    const [a, b] = L.S.parts.slice(-2);
    L.S.instances = L.S.instances.filter((i) => ![a.id, b.id].includes(i.part));
    L.S.instances.push({id: 'tA', part: a.id, sheet: 0, x: 60, y: 60, rot: 0}, {id: 'tB', part: b.id, sheet: 0, x: 100, y: 60, rot: 0});
    L.S.sheet = 0; document.querySelector('.rtab[data-tab=blkLayers]').click();  document.getElementById('secReview').open = true;
  }, [bad, sq]);
  await pc.evaluate(() => { window.__lznest.view.redraw(); document.querySelector('#kerf').value = '0.2'; document.querySelector('#kerf').dispatchEvent(new Event('change')); });
  await sleep(1500);
  const list = await pc.evaluate(() => [...document.querySelectorAll('#reviewList .rv-item')].map((d) => d.innerText.replace(/\s+/g, ' ')));
  const has = (re) => list.some((t) => re.test(t));
  R.check('Detecta el corte repetido', has(/repetido/i), '');
  R.check('Detecta el contorno casi cerrado', has(/casi cerrado/i));
  R.check('Detecta el trazo sin largo', has(/sin largo/i));
  R.check('Detecta el detalle más chico que el kerf', has(/kerf/i));
  R.check('Detecta los tramos de corte compartidos (líneas dobles u orillas comunes)', has(/compartidos/i));
  R.check('El marcado abierto no se reporta', !list.some((t) => /marcado/i.test(t) && /abierto/i.test(t)));
  R.check('Cada hallazgo dice pieza, hoja, gravedad y motivo', list.every((t) => /hoja \d/.test(t) && /(Error|Aviso|Nota)/i.test(t)), list.length + ' hallazgos · ' + list.filter((t) => !(/hoja \d/.test(t) && /(Error|Aviso|Nota)/i.test(t))).join(' || '));
  await pc.evaluate(() => { const b = [...document.querySelectorAll('#reviewList .rv-item')].find((d) => /casi cerrado/i.test(d.innerText)); b.querySelector('.acts .btn').click(); });
  await sleep(600); await closeModals(pc);
  await pc.evaluate(() => { const b = [...document.querySelectorAll('#reviewList .rv-item')].find((d) => /casi cerrado/i.test(d.innerText)); b.querySelector('.acts .btn').click(); });
  await sleep(500);
  await pc.screenshot({path: `${OUT}/pc-revision-lista.png`});
  // Corregir: comparación antes/después y confirmación.
  await pc.evaluate(() => { const b = [...document.querySelectorAll('#reviewList .rv-item')].find((d) => /casi cerrado/i.test(d.innerText)); [...b.querySelectorAll('.acts .btn')].find((x) => /Cerrar/.test(x.textContent)).click(); });
  await sleep(500);
  const dlg = await pc.evaluate(() => ({open: document.querySelector('#modal').open, figs: document.querySelectorAll('#modal .fix-compare figure').length}));
  R.check('Corregir muestra antes/después y pide confirmación', dlg.open && dlg.figs === 2);
  await pc.screenshot({path: `${OUT}/pc-revision-antes-despues.png`});
  await pc.evaluate(() => [...document.querySelector('#modalActions').children].find((b) => b.value === 'yes').click());
  await sleep(1200);
  const after = await pc.evaluate(() => [...document.querySelectorAll('#reviewList .rv-item')].some((d) => /casi cerrado/i.test(d.innerText)));
  R.check('Tras confirmar, el hallazgo desaparece', !after);
  await pc.keyboard.press('Control+z'); await sleep(1200);
  const undone = await pc.evaluate(() => [...document.querySelectorAll('#reviewList .rv-item')].some((d) => /casi cerrado/i.test(d.innerText)));
  R.check('Deshacer (Ctrl+Z) lo regresa', undone);
  // Trayectorias finales: con kerf 0.2 las piezas pegadas ya no comparten orilla → nada que unificar; con kerf 0 sí.
  const lenOf = async () => pc.evaluate(async () => { const L = window.__lznest; const job = await L.buildJob({bed: {width: 400, height: 400}, mode: 'cut', origin: 'home', profile: {board: 'M3', maxPower: 100}}).catch((e) => ({err: e.message})); if (job.err) return job.err; const op = job.operations.find((o) => /Corte/.test(o.name)); return op.paths.reduce((t, p) => { let l = 0; for (let i = 1; i < p.points.length; i++) l += Math.hypot(p.points[i][0] - p.points[i - 1][0], p.points[i][1] - p.points[i - 1][1]); if (p.closed) l += Math.hypot(p.points[0][0] - p.points.at(-1)[0], p.points[0][1] - p.points.at(-1)[1]); return t + l; }, 0); });
  const two = `<svg xmlns="http://www.w3.org/2000/svg" width="80mm" height="40mm" viewBox="0 0 80 40"><rect x="0" y="0" width="40" height="40" fill="none" stroke="#ff0000" stroke-width="0.1"/><rect x="40" y="0" width="40" height="40" fill="none" stroke="#ff0000" stroke-width="0.1"/></svg>`;
  await pc.evaluate(async (two) => { const k = document.querySelector('#kerf'); k.value = '0'; k.dispatchEvent(new Event('change')); const L = window.__lznest; L.S.settings.split = false; L.S.instances = []; await L.importFiles([{name: 'dos-cuadros.svg', kind: 'svg', text: two}]); const p = L.S.parts.at(-1); L.S.instances = [{id: 'tC', part: p.id, sheet: 0, x: 100, y: 60, rot: 0}]; L.S.sheet = 0; L.view.redraw(); }, two);
  await sleep(800);
  const off = await lenOf();
  R.check('Trayectorias finales: el lado compartido se corta una sola vez (320 → 280 mm, optimizador existente)', typeof off === 'number' && Math.abs(off - 280) < 0.5, `${typeof off === 'number' ? off.toFixed(1) : off} mm`);
  await pc.evaluate(() => { const c = document.querySelector('#spreadOrder'); c.checked = true; c.dispatchEvent(new Event('change')); });
  await sleep(800);
  const on = await lenOf();
  R.check('El orden alternado no pierde ni repite corte', typeof on === 'number' && Math.abs(on - off) < 0.5, `${on} mm`);
  await pc.evaluate(() => { const c = document.querySelector('#heatView'); c.checked = true; c.dispatchEvent(new Event('change')); });
  await sleep(1200); await closeModals(pc);
  const stats = await pc.$eval('#pathStats', (e) => e.textContent);
  R.check('Muestra ahorro y calor como estimación relativa', /relativ/i.test(stats) && /no son temperaturas/i.test(stats), stats);
  await pc.screenshot({path: `${OUT}/pc-calor-relativo.png`});
  R.check('Sin errores de JavaScript', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) { console.error(e); R.check('sin errores', false, e.message); }
finally { console.log(JSON.stringify(R.list.filter((x) => !x.ok))); cleanup(); process.exit(0); }
