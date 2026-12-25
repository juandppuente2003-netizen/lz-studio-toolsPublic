// 2.1.0 · Ventana «Fibra» (EZCAD2) de punta a punta en SIMULACIÓN. No abre el USB ni usa ninguna máquina.
import {launch, closeModals, sleep, results} from './e2e-lib.mjs';
const OUT = process.argv[2] || '/tmp/fib/out';
process.env.LZ_EMBED_TEST = '1';
const R = results();
const {pc, browser, cleanup} = await launch({out: OUT, ud: '/tmp/fib/ud', display: ':97', port: 9361, bridge: false});
const errors = [];
try {
  await closeModals(pc);
  const k40Before = await pc.evaluate(() => localStorage.getItem('lznest-settings-v1'));
  R.check('K40: el interruptor muestra K40 activo', await pc.evaluate(() => document.getElementById('swK40').classList.contains('on') && !document.body.classList.contains('fiber')));
  await pc.evaluate(() => window.lz.fiber.open());
  let fp = null;
  for (let i = 0; i < 60 && !fp; i++) { fp = browser.contexts().flatMap((c) => c.pages()).find((p) => /machine=fiber/.test(p.url())); if (!fp) await sleep(500); }
  R.check('Se abre la ventana Fibra', !!fp);
  fp.on('pageerror', (e) => errors.push(e.message));
  await fp.waitForFunction(() => window.__lznest?.S, null, {timeout: 30000}); await sleep(1500);
  await closeModals(fp);
  const ui = await fp.evaluate(() => ({fiber: document.body.classList.contains('fiber'), title: document.title, posicionar: getComputedStyle(document.getElementById('rtLaser')).display,
    panel: !!document.getElementById('fibImport'), bed: window.__lznest.S.settings.bed, sw: document.getElementById('swFiber').classList.contains('on'),
    k40Board: getComputedStyle(document.getElementById('board').closest('details')).display}));
  R.check('Fibra: modo fibra, título y campo 110 × 110', ui.fiber && ui.title === 'LZ Nest · Fibra' && ui.bed.width === 110 && ui.bed.height === 110 && ui.sw, JSON.stringify(ui));
  R.check('Fibra: se ocultan Posicionar y la placa de la K40', ui.posicionar === 'none' && ui.k40Board === 'none');
  R.check('Fibra: panel con importar markcfg7', ui.panel);

  // Diseño: cuadro negro (relleno), círculo azul (marcado) y rectángulo rojo (corte).
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="40mm" viewBox="0 0 60 40">
    <rect x="2" y="2" width="20" height="20" fill="#000"/><circle cx="40" cy="12" r="8" fill="none" stroke="#0000ff" stroke-width="0.2"/>
    <rect x="1" y="28" width="58" height="10" fill="none" stroke="#ff0000" stroke-width="0.2"/></svg>`;
  await fp.evaluate(async (svg) => { const L = window.__lznest; L.S.settings.split = false; await L.importFiles([{name: 'placa.svg', kind: 'svg', text: svg}]); }, svg);
  for (let i = 0; i < 40 && await fp.evaluate(() => window.__lznest.S.nesting); i++) await sleep(250);
  await sleep(1500);
  const metas = await fp.evaluate(() => [...document.querySelectorAll('#opList .op3 .js-meta')].map((m) => m.textContent));
  R.check('Capas: relleno y contornos calculados', /líneas de relleno/.test(metas[0]) && /contornos/.test(metas[1]) && /contornos/.test(metas[2]), JSON.stringify(metas));
  const fields = await fp.evaluate(() => { const c = document.querySelector('.op3[data-op=op-grabado]'); return {freq: c.querySelector('.js-freq').value, interval: c.querySelector('.js-interval').value, power: getComputedStyle(c.querySelector('.js-power-row')).display}; });
  R.check('Capas: frecuencia, intervalo y potencia de fibra', fields.freq === '40' && fields.interval === '0.03' && fields.power !== 'none', JSON.stringify(fields));

  // Aislamiento: la K40 no cambió y la fibra guarda aparte.
  const k40After = await pc.evaluate(() => localStorage.getItem('lznest-settings-v1'));
  const fibLS = await fp.evaluate(() => JSON.parse(localStorage.getItem('lznest-settings-v1') || '{}'));
  const diff = (() => { try { const a = JSON.parse(k40Before || '{}'), b = JSON.parse(k40After || '{}'); return Object.keys({...a, ...b}).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])); } catch { return ['?']; } })();
  R.check('Aislamiento: la K40 no recibió nada de la fibra', !(k40After || '').includes('"fiber"') && !diff.some((k) => /fiber|bed|sheet|plan|materials/.test(k)), 'claves distintas: ' + diff.join(','));
  R.check('Aislamiento: la fibra guarda su perfil en su propio almacenamiento', !!fibLS.fiber?.profile);

  // Conectar en SIMULACIÓN.
  R.check('Simulación activada por defecto', await fp.evaluate(() => document.getElementById('fibSim').checked));
  await fp.evaluate(() => { document.querySelector('.rtab[data-tab=blkMachine]').click(); document.getElementById('btnConnect').click(); });
  await fp.waitForFunction(() => window.__lznest.machine.machine?.connected, null, {timeout: 60000});
  const conn = await fp.evaluate(() => ({t: document.getElementById('connTitle').textContent, sim: window.__lznest.machine.machine.simulation}));
  R.check('Conectada en SIMULACIÓN', conn.sim && /SIMULACIÓN/.test(conn.t), JSON.stringify(conn));
  await closeModals(fp); await sleep(400); await fp.screenshot({path: `${OUT}/fibra-maquina.png`});

  // Luz roja.
  await fp.evaluate(() => document.getElementById('btnFrame').click());
  await fp.waitForFunction(() => window.__lznest.machine.status?.state === 'lighting', null, {timeout: 10000});
  R.check('Luz roja: encendida y el botón dice «Apagar luz»', await fp.evaluate(() => /Apagar luz/.test(document.getElementById('btnFrame').textContent)));
  await fp.evaluate(() => document.getElementById('btnFrame').click());
  await fp.waitForFunction(() => window.__lznest.machine.status?.state === 'idle', null, {timeout: 10000});
  R.check('Luz roja: apagada', true);

  // Iniciar (simulación) con confirmación.
  const runOnce = async () => {
    await fp.evaluate(() => document.getElementById('btnRun').click());
    await fp.waitForFunction(() => document.getElementById('modal')?.open, null, {timeout: 20000});
    const text = await fp.evaluate(() => document.getElementById('modal').textContent);
    await fp.evaluate(() => [...document.getElementById('modalActions').children].at(-1).click());
    await fp.waitForFunction(() => window.__lznest.machine.status?.last && window.__lznest.machine.status.state === 'idle' && !window.__lznest.machine.busy, null, {timeout: 60000});
    return {text, st: await fp.evaluate(() => window.__lznest.machine.status)};
  };
  let r1 = await runOnce();
  R.check('Confirmación con parámetros y SIMULACIÓN', /SIMULACIÓN/.test(r1.text) && /kHz/.test(r1.text) && /Tiempo estimado/.test(r1.text), r1.text.slice(0, 160));
  R.check('Trabajo simulado terminado con marcas reales en las listas', r1.st.last.result === 'done' && r1.st.sim.marks > 100, JSON.stringify({last: r1.st.last, sim: r1.st.sim}));

  // Vista previa.
  await fp.evaluate(() => document.getElementById('btnPreview2').click());
  await fp.waitForFunction(() => document.querySelector('#modal[open] canvas.fib-preview'), null, {timeout: 20000});
  await sleep(300); await fp.screenshot({path: `${OUT}/fibra-vista-previa.png`});
  await fp.evaluate(() => [...document.getElementById('modalActions').children].at(-1).click());
  R.check('Vista previa de la fibra', true);

  // Rotativo: mandril, termo de 87 mm, franjas de 3 mm.
  await fp.evaluate(() => {
    const set = (id, v) => { const e = document.getElementById(id); if (e.type === 'checkbox') e.checked = v; else e.value = v; e.dispatchEvent(new Event('change')); };
    set('fibRotOn', true); set('fibRotType', 'chuck'); set('fibRotObj', 87); set('fibRotSplit', 3);
  });
  await sleep(800);
  const bed = await fp.evaluate(() => window.__lznest.S.settings.bed);
  R.check('Rotativo: la hoja mide la vuelta del termo (π × 87)', Math.abs(bed.height - Math.PI * 87) < 0.02 && bed.width === 110, JSON.stringify(bed));
  await fp.evaluate(() => document.querySelector('.rtab[data-tab=blkLayers]').click());
  await sleep(800);
  r1 = await runOnce();
  R.check('Rotativo: franjas en la confirmación', /franjas de 3\.00 mm/.test(r1.text), r1.text.slice(0, 220));
  R.check('Rotativo: terminó y regresó al inicio', r1.st.last.result === 'done' && r1.st.axis === 0, JSON.stringify(r1.st.last));
  await fp.evaluate(() => { const e = document.getElementById('fibRotOn'); e.checked = false; e.dispatchEvent(new Event('change')); });
  await sleep(600);

  // Prueba de matriz.
  await fp.evaluate(() => document.getElementById('btnProbeta').click());
  await fp.waitForFunction(() => document.getElementById('mxCols'), null, {timeout: 10000});
  await fp.evaluate(() => [...document.getElementById('modalActions').children].at(-1).click());
  await fp.waitForFunction(() => document.getElementById('modal')?.open && /Columnas/.test(document.getElementById('modal').textContent), null, {timeout: 20000});
  const mtext = await fp.evaluate(() => document.getElementById('modal').textContent);
  await fp.evaluate(() => [...document.getElementById('modalActions').children].at(-1).click());
  await fp.waitForFunction(() => window.__lznest.machine.status?.last?.name === 'Prueba de matriz' && window.__lznest.machine.status.state === 'idle', null, {timeout: 60000});
  R.check('Prueba de matriz: leyenda de potencias y frecuencias, terminada', /20%/.test(mtext) && /kHz/.test(mtext), mtext.slice(0, 200));

  // Material de fibra.
  await fp.evaluate(() => { const s = document.getElementById('fibMat'); s.value = 'f-powder'; s.dispatchEvent(new Event('change')); });
  await sleep(500);
  const g = await fp.evaluate(() => window.__lznest.S.plan.operations.find((o) => o.id === 'op-grabado'));
  R.check('Material «Termo powder coat» aplicado', g.power === 60 && g.speed === 1000 && g.passes === 2 && g.fiber.cross === true, JSON.stringify({p: g.power, s: g.speed, n: g.passes, f: g.fiber}));
  await fp.evaluate(() => document.querySelector('.rtab[data-tab=blkLayers]').click()); await sleep(400);
  await fp.screenshot({path: `${OUT}/fibra-capas.png`});

  // Cuadro de prueba de 50 mm y corrección de escala.
  await fp.evaluate(() => { document.querySelector('.rtab[data-tab=blkMachine]').click(); document.getElementById('fibCal').click(); });
  await fp.waitForFunction(() => document.getElementById('modal')?.open && /Mide el cuadro/.test(document.getElementById('modal').textContent), null, {timeout: 20000});
  await fp.evaluate(() => [...document.getElementById('modalActions').children].at(-1).click());
  await fp.waitForFunction(() => window.__lznest.machine.status?.last?.name === 'Cuadro de prueba 50 mm' && window.__lznest.machine.status.state === 'idle', null, {timeout: 60000});
  await fp.evaluate(() => { document.getElementById('fibMeasX').value = '49.5'; document.getElementById('fibMeasY').value = '50.2'; document.getElementById('fibScaleFix').click(); });
  await sleep(300);
  const sc = await fp.evaluate(() => { const p = window.__lznest.S.settings.fiber.profile; return [p.scaleX, p.scaleY, document.getElementById('fibScaleNote').textContent]; });
  R.check('Cuadro de 50 mm y corrección de escala (49.5 → 101.01 %)', sc[0] === 1.0101 && Math.abs(sc[1] - 0.99602) < 1e-5 && /101\.01/.test(sc[2]), JSON.stringify(sc));
  await fp.evaluate(() => document.getElementById('fibScaleReset').click());
  // Desconectar y la K40 sigue igual.
  await fp.evaluate(() => { document.querySelector('.rtab[data-tab=blkMachine]').click(); document.getElementById('btnDisconnect').click(); });
  await fp.waitForFunction(() => !window.__lznest.machine.machine?.connected, null, {timeout: 10000});
  R.check('Desconectar libera el USB', true);
  R.check('K40: su píldora sigue siendo de la K40', /K40/.test(await pc.evaluate(() => document.getElementById('machinePill').textContent)));
  R.check('Sin errores de JavaScript en la ventana Fibra', !errors.length, errors.join(' | '));
} catch (e) { R.check('Prueba completa', false, e.stack); }
finally {
  try { await (await import('node:child_process')).execSync('pkill -f fiber_bridge.py || true'); } catch {}
  await cleanup();
  const bad = R.list.filter((x) => !x.ok); console.log(bad.length ? `FALLAS: ${bad.length}` : 'TODO OK');
}
