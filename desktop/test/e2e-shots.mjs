// Capturas de la interfaz con datos de ejemplo (parches de gorra) a varias resoluciones y escalas de Windows.
// node test/e2e-shots.mjs <salida> <etiqueta>  · Sin USB: conector en simulación.
import {launch, closeModals, importSvg, connectSim, sleep} from './e2e-lib.mjs';
import {readFileSync} from 'node:fs';
const OUT = process.argv[2] || '/tmp/shots', TAG = process.argv[3] || 'antes';
const SIZES = (process.env.SIZES || '1366x768@1,1440x900@1,1920x1080@1').split(',').map((s) => { const [wh, f] = s.split('@'); const [w, h] = wh.split('x').map(Number); return {w, h, f: Number(f || 1)}; });
const parche = readFileSync('/tmp/s1/parche.svg', 'utf8');
for (const [i, sz] of SIZES.entries()) {
  const {pc, cleanup} = await launch({out: OUT, ud: `/tmp/shots-ud-${i}`, size: [sz.w, sz.h], display: `:${90 + i}`, port: 9340 + i, scale: sz.f});
  try {
    const errors = []; pc.on('pageerror', (e) => errors.push(e.message)); pc.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await closeModals(pc);
    await importSvg(pc, 'parche-gorra.svg', parche);
    await pc.waitForFunction(() => !window.__lznest.S.nesting, null, {timeout: 60000}); await closeModals(pc);
    // Todo a la bandeja y 12 copias: el acomodo se aplica directo (sin comparar con uno anterior).
    await pc.evaluate(() => { const L = window.__lznest, p = L.S.parts.at(-1); for (const i of L.S.instances) i.sheet = -1; for (let i = 0; i < 11; i++) L.S.instances.push({id: 'c' + i, part: p.id, x: 0, y: 0, rot: 0, sheet: -1}); L.startNesting(); });
    await pc.waitForFunction(() => !window.__lznest.S.nesting && window.__lznest.S.instances.some((i) => i.sheet >= 0), null, {timeout: 60000});
    await connectSim(pc).catch(() => {});
    await closeModals(pc); await sleep(800);
    const name = `${TAG}-pc-${sz.w}x${sz.h}${sz.f !== 1 ? '@' + Math.round(sz.f * 100) : ''}`;
    await pc.screenshot({path: `${OUT}/${name}.png`});
    // Problemas de maquetación: textos recortados y elementos encimados en la interfaz principal.
    const issues = await pc.evaluate(() => {
      const vis = (e) => { const r = e.getBoundingClientRect(); const st = getComputedStyle(e); return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && !e.closest('[hidden],dialog:not([open])'); };
      const clipped = [...document.querySelectorAll('button, label, .btn, h2, h3, .tab, .rtabs button, .rail-btn')].filter((e) => vis(e) && e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflow !== 'visible' && !/ellipsis/.test(getComputedStyle(e).textOverflow)).map((e) => (e.id || e.textContent.trim()).slice(0, 30));
      return {clipped: [...new Set(clipped)].slice(0, 20), w: innerWidth, h: innerHeight, dpr: devicePixelRatio};
    });
    console.log(name, JSON.stringify({...issues, errors: errors.slice(0, 5)}));
    if (process.env.TABS) for (const t of ['blkLaser', 'blkMachine', 'blkProd']) { await pc.evaluate((id) => document.querySelector(`.rtab[data-tab=${id}]`).click(), t); await sleep(400); await pc.screenshot({path: `${OUT}/${name}-${t}.png`}); }
  } catch (e) { console.error(sz, e.message); }
  finally { cleanup(); await sleep(800); }
}
process.exit(0);
