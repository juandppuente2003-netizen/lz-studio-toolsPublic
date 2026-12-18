// Graba la demostración de ~30 s para la página de descarga: app real, conector en SIMULACIÓN (sin USB ni láser).
// node test/demo-video.mjs <carpeta>  → cuadros JPG + tiempos (frames.txt) para ffmpeg.
import {launch, closeModals, connectSim, sleep} from './e2e-lib.mjs';
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
const OUT = process.argv[2] || '/tmp/s7/demo'; mkdirSync(OUT, {recursive: true});
const {pc, cleanup} = await launch({out: OUT, ud: '/tmp/s7/ud-demo', size: [1440, 900]});
const frames = []; let t0 = 0, n = 0;
async function shoot(ms) { const end = Date.now() + ms; while (Date.now() < end) { const f = `${OUT}/f${String(n++).padStart(4, '0')}.jpg`; await pc.screenshot({path: f, type: 'jpeg', quality: 72}); frames.push([f, Date.now()]); await sleep(60); } }
try {
  // Sin la ventana de novedades: se marca la versión como vista y se recarga.
  await pc.evaluate(async () => { const v = await window.lz?.app?.version?.(); const k = 'lznest-settings-v1'; const o = JSON.parse(localStorage.getItem(k) || '{}'); o.seenVersion = v; localStorage.setItem(k, JSON.stringify(o)); });
  await pc.reload(); await pc.waitForFunction(() => window.__lznest?.S, null, {timeout: 30000}); await sleep(1500);
  await closeModals(pc);
  await pc.evaluate(() => { const s = window.__lznest.S.settings; s.time = 6; s.earlyStop = true; s.earlyStopSec = 3; document.getElementById('nestTime').value = '6'; s.liveSim = {open: true, speed: 'auto'}; });
  t0 = Date.now();
  await shoot(1500);
  const svg = readFileSync('/tmp/s1/parche.svg', 'utf8');
  pc.evaluate(async (t) => { const L = window.__lznest; await L.importFiles([{name: 'parche-gorra.svg', kind: 'svg', text: t}]); }, svg);
  await shoot(2000);
  await pc.waitForFunction(() => !window.__lznest.S.nesting, null, {timeout: 30000});
  await closeModals(pc);
  await pc.evaluate(() => { const L = window.__lznest; const p = L.S.parts.at(-1); for (let i = 0; i < 15; i++) L.S.instances.push({id: 'd' + i, part: p.id, x: 0, y: 0, rot: 0, sheet: -1}); L.S.instances.forEach((i) => { i.sheet = -1; }); L.view.redraw(); });
  pc.evaluate(() => window.__lznest.startNesting());
  await shoot(7500);
  await closeModals(pc);
  await connectSim(pc).catch(() => {});
  await pc.evaluate(() => document.querySelector('.rtab[data-tab=blkMachine]').click());
  await shoot(2500);
  await pc.evaluate(() => document.querySelector('.rtab[data-tab=blkLayers]').click());
  await shoot(6000);
  // Iniciar en simulación: confirmación y fin confirmado.
  pc.evaluate(() => document.querySelector('#btnRun').click());
  await shoot(3000);
  await pc.evaluate(() => { const b = [...document.querySelector('#modalActions').children].find((x) => x.value === 'yes'); b?.click(); });
  await shoot(5000);
} catch (e) { console.error(e); }
finally {
  // Lista para ffmpeg (concat) con la duración real de cada cuadro.
  let txt = '';
  frames.forEach(([f, t], i) => { const next = frames[i + 1]?.[1] ?? t + 100; txt += `file '${f}'\nduration ${((next - t) / 1000).toFixed(3)}\n`; });
  txt += `file '${frames.at(-1)[0]}'\n`;
  writeFileSync(`${OUT}/frames.txt`, txt);
  console.log(`${frames.length} cuadros en ${((frames.at(-1)[1] - t0) / 1000).toFixed(1)} s`);
  cleanup(); process.exit(0);
}
