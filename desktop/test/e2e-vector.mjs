// Vectorizador en la app: Acomodo y Diseño, retoques, cancelar y deshacer. No toca la máquina.
import fs from 'node:fs';
import {launch, closeModals, sleep, results} from './e2e-lib.mjs';
const OUT = process.argv[2] || '/tmp/vec/out'; fs.rmSync('/tmp/vec/ud', {recursive: true, force: true});
const R = results(); const ok = (c, m, d = '') => R.check(m, c, d);
const {pc, cleanup} = await launch({out: OUT, ud: '/tmp/vec/ud', port: 9393, size: [1500, 900]});
const errors = []; pc.on('pageerror', (e) => errors.push(e.message));
const ready = async () => { await pc.waitForFunction(() => { const d = document.getElementById('vzDialog'); return d && d.querySelector('.vz-busy').hidden && !d.querySelector('.vz-foot .primary').disabled; }, null, {timeout: 120000}); await sleep(150); };
const info = () => pc.evaluate(() => document.querySelector('.vz-info').textContent);
const press = (t) => pc.evaluate((t) => [...document.querySelectorAll('#vzDialog button')].find((b) => b.textContent.startsWith(t)).click(), t);
try {
  await sleep(1500); await closeModals(pc);
  const png = await pc.evaluate(() => { const c = document.createElement('canvas'); c.width = 600; c.height = 400; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 600, 400); g.fillStyle = '#000'; g.beginPath(); g.arc(200, 200, 120, 0, 7); g.arc(200, 200, 60, 0, 7, true); g.fill('evenodd'); g.fillRect(400, 100, 120, 200); g.fillRect(560, 20, 10, 10); return c.toDataURL('image/png'); });
  const color = await pc.evaluate(() => { const c = document.createElement('canvas'); c.width = 400; c.height = 300; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 400, 300); g.fillStyle = '#d22'; g.fillRect(50, 50, 300, 200); g.fillStyle = '#111'; g.beginPath(); g.arc(200, 150, 60, 0, 7); g.fill(); return c.toDataURL('image/png'); });
  // Se importa como lo haría el usuario: archivo de imagen y medida.
  const imp = async (href, name) => { const p = pc.evaluate(([href, name]) => window.__lznest.importFiles([{name, kind: 'image', dataUrl: href}]), [href, name]); await sleep(900); await pc.evaluate(() => document.querySelector('#modal[open] #modalActions .primary, #modal[open] #modalActions button:last-child')?.click()); await p; await sleep(500); await pc.evaluate(() => { const L = window.__lznest, i = L.S.instances.at(-1); if (i.sheet < 0) Object.assign(i, {sheet: 0, x: 120, y: 90}); L.S.selection = new Set([i.id]); L.paintSelection(); }); };
  await imp(png, 'logo.png');
  const box0 = await pc.evaluate(() => { const L = window.__lznest, i = L.S.instances.at(-1), g = L.S.parts.at(-1).geom; return [i.x, i.y, g.width, g.height]; });
  pc.evaluate(() => { window.__lznest.dlg.traceDialog(); }); await ready(); await pc.screenshot({path: `${OUT}/acomodo.png`});
  ok(/^4 contornos/.test(await info()), 'encuentra anillo, hueco, cuadro y mancha', await info());
  // Borrar una mancha con clic y rellenar el hueco; Deshacer lo regresa.
  await press('Vector'); await press('Borrar'); const at = async (x, y) => { const p = await pc.evaluate(([x, y]) => { const r = document.querySelector('.vz-stage canvas').getBoundingClientRect(), z = Math.min((r.width - 40) / 600, (r.height - 40) / 400); return [r.left + (r.width - 600 * z) / 2 + x * z, r.top + (r.height - 400 * z) / 2 + y * z]; }, [x, y]); await pc.mouse.click(p[0], p[1]); await sleep(150); };
  await at(565, 25); ok(/^3 contornos/.test(await info()), 'clic en la mancha la quita', await info()); await at(200, 200); ok(/^2 contornos/.test(await info()), 'clic en el hueco lo rellena'); await press('Deshacer'); ok(/^3 contornos/.test(await info()), 'Deshacer lo regresa');
  await press('Crear vector'); await sleep(900);
  const g = await pc.evaluate(() => { const L = window.__lznest, p = L.S.parts.at(-1), e = p.geom.elements[0], i = L.S.instances.at(-1); return {img: p.geom.images.length, n: e.subpaths.length, fill: e.fill?.color, w: p.geom.width, h: p.geom.height, x: i.x, y: i.y, pts: e.subpaths.reduce((t, s) => t + s.points.length, 0)}; });
  const k = box0[2] / 600; ok(g.img === 0 && g.n === 3 && g.fill === '#000000', 'la imagen se cambia por el vector de grabado', JSON.stringify(g));
  ok(Math.abs(g.w - 440 * k) < 0.1 && Math.abs(g.h - 240 * k) < 0.1, 'conserva el tamaño real', `${g.w.toFixed(2)} × ${g.h.toFixed(2)} mm`); ok(Math.abs(g.x - (box0[0] + (300 - 300) * k)) < 0.1 && Math.abs(g.y - box0[1]) < 0.1, 'y no se mueve de lugar');
  const job = await pc.evaluate(async () => { const L = window.__lznest, j = await L.buildJob({bed: L.S.settings.bed, mode: 'cut', origin: 'home', profile: {board: 'M3', maxPower: 100}}); return j.operations.map((o) => o.type).join(); }); ok(job === 'raster', 'el trabajo se arma bien (solo se prepara)', job);
  await pc.keyboard.press('Control+z'); await sleep(700); ok(await pc.evaluate(() => window.__lznest.S.parts.at(-1).geom.images.length === 1 && !window.__lznest.S.parts.at(-1).geom.elements.length), 'Ctrl+Z regresa la imagen');
  // Colores: cada uno con su trabajo.
  await imp(color, 'color.png'); pc.evaluate(() => { window.__lznest.dlg.traceDialog(); }); await ready(); ok(await pc.evaluate(() => document.querySelectorAll('.vz-color').length === 2 && document.querySelector('.vz-types .on b').textContent === 'Varios colores'), 'detecta que es a color y encuentra 2 tintas');
  await pc.evaluate(() => { const s = [...document.querySelectorAll('.vz-color')].find((r) => /#d/.test(r.textContent)).querySelector('select'); s.value = 'cut'; s.dispatchEvent(new Event('change')); }); await pc.screenshot({path: `${OUT}/colores.png`}); await press('Crear vector'); await sleep(900);
  ok(await pc.evaluate(() => { const e = window.__lznest.S.parts.at(-1).geom.elements; return e.some((x) => x.stroke?.color === '#ff0000') && e.some((x) => x.fill?.color === '#000000'); }), 'rojo a Corte y negro a Grabado');
  const n0 = await pc.evaluate(() => JSON.stringify(window.__lznest.S.parts.length)); await pc.evaluate(() => window.__lznest.S.selection); await pc.keyboard.press('Control+z'); await sleep(500); pc.evaluate(() => { const L = window.__lznest; L.S.selection = new Set([L.S.instances.at(-1).id]); L.dlg.traceDialog(); }); await ready(); await pc.keyboard.press('Escape'); await sleep(400);
  ok(await pc.evaluate((n0) => !document.getElementById('vzDialog') && JSON.stringify(window.__lznest.S.parts.length) === n0 && window.__lznest.S.parts.at(-1).geom.images.length === 1, n0), 'Escape cancela sin cambiar nada');
  // Diseño: curvas de verdad, y con la imagen girada caen en su sitio.
  await pc.click('.rail-btn[data-view=design]'); await sleep(1500); await closeModals(pc);
  const st = async (mode) => { await pc.evaluate(async (href) => { const s = window.__lzstudio(), pp = s.pp, r = new pp.Raster(href); await new Promise((f) => { r.onLoad = f; }); s.userLayers()[0].addChild(r); r.scale(0.1); r.position = new pp.Point(120, 80); r.rotate(30); r.data = {name: 'logo.png'}; s.setSel([r]); window.__rb = r.localToGlobal ? r.matrix.transform(new pp.Point(100, 0)) : null; }, png); await pc.evaluate(() => { const b = [...document.querySelectorAll('#designview button')].find((b) => /Vectorizar/.test(b.textContent)); b.click(); }); await ready(); if (mode) { await press(mode); await ready(); } };
  await st(); await pc.screenshot({path: `${OUT}/diseno.png`}); await press('Crear vector'); await sleep(600);
  const d = await pc.evaluate(() => { const s = window.__lzstudio(), it = s.sel[0], sq = it.children.find((c) => c.segments.length === 4 && c.segments.every((q) => q.handleIn.isZero()) && c.bounds.width > 8), c = sq?.bounds.center; return {type: it.className, curves: it.children.some((c) => c.segments.some((q) => !q.handleOut.isZero())), c: c && [c.x, c.y], raster: s.project?.activeLayer?.children.some((x) => x instanceof s.pp.Raster)}; }).catch((e) => ({e: e.message}));
  const a = Math.PI / 6, X = 120 + 16 * Math.cos(a), Y = 80 + 16 * Math.sin(a); ok(d.curves && d.c && Math.hypot(d.c[0] - X, d.c[1] - Y) < 0.1, 'Diseño: curvas Bézier, con la imagen girada en su sitio', JSON.stringify(d));
  await st('Línea central'); await press('Crear vector'); await sleep(600); ok(await pc.evaluate(() => { const s = window.__lzstudio().sel; return s.length > 0 && s.every((p) => p.strokeColor && !p.fillColor); }), 'Línea central crea trazos azules de marcado');
  ok(!errors.length, 'sin errores de JavaScript', errors.join(' | '));
} catch (e) { ok(false, 'prueba completa', e.message); await pc.screenshot({path: `${OUT}/fallo.png`}).catch(() => {}); } finally { cleanup(); process.exit(R.list.some((x) => !x.ok) ? 1 : 0); }
