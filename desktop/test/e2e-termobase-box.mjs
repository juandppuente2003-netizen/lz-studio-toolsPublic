// Una base para termo que llega de Box se puede ajustar en el Acomodo. No toca la máquina.
import fs from 'node:fs';
import {launch, closeModals, sleep, results} from './e2e-lib.mjs';
const UD = '/tmp/tb/ud3'; fs.rmSync(UD, {recursive: true, force: true});
const R = results(), {pc, cleanup} = await launch({out: '/tmp/tb/out', ud: UD, port: 9399, display: ':94', size: [1500, 900]}), errors = []; pc.on('pageerror', (e) => errors.push(e.message));
try {
  await sleep(1500); await closeModals(pc);
  await pc.evaluate(async () => { const G = await import('./boxgen/geometry.js'), M = await import('./boxgen/models.js'), L = await import('./boxgen/layout-plus.js'), s = {...G.defaults, ...M.modelPresets.termobase, model: 'termobase'}, a = L.arrange(G.generate(s), s), files = []; for (let i = 0; i < a.count; i++) files.push({name: `hoja-${i + 1}.svg`, kind: 'svg', text: G.svgExport(a.panels.filter((p) => p.sheet === i), s)}); await window.__lznest.importFiles(files, {fromBox: true, boxInfo: {state: s}}); });
  await sleep(1200); const st = () => pc.evaluate(() => ({n: window.__lznest.S.parts.length, t: document.getElementById('boxPanel').textContent, tray: window.__lznest.S.instances.filter((i) => i.sheet < 0).length})); let a = await st();
  R.check('llegan 12 piezas en sus hojas', a.n === 12 && a.tray === 0, `${a.n}, bandeja ${a.tray}`); R.check('pide medidas del termo, no de caja', /Boca del termo/.test(a.t) && !/Ancho \(X\)/.test(a.t) && /Base de 206/.test(a.t), a.t.slice(0, 300));
  await pc.evaluate(() => { const P = document.getElementById('boxPanel'), i = [...P.querySelectorAll('input')][3]; i.value = 198; i.dispatchEvent(new Event('input')); [...P.querySelectorAll('button')].find((b) => b.textContent === 'Aplicar a la caja').click(); }); await sleep(2500); a = await st();
  R.check('se regenera con el largo nuevo', a.n === 12 && /Base de 23\d/.test(a.t), a.t.match(/Base de [^m]*/)?.[0]); R.check('sin errores', !errors.length, errors.join());
} finally { cleanup(); }
process.exit(R.list.every((r) => r.ok) ? 0 : 1);
