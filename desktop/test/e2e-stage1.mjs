// Prueba de punta a punta de la Etapa 1 (no está en npm test: necesita Electron, Xvfb y el conector en simulación).
// node test/e2e-stage1.mjs <carpeta de salida>. Nunca abre USB: el conector arranca en simulación (sin --usb).
import {spawn} from 'node:child_process';
import {readFileSync, mkdirSync, rmSync} from 'node:fs';
import {chromium} from '/opt/npm-tools/node_modules/playwright/index.mjs';
rmSync('/tmp/s1/ud', {recursive: true, force: true}); const OUT = process.argv[2] || '/tmp/s1/out'; mkdirSync(OUT, {recursive: true});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];
const run = (cmd, args, opts = {}) => { const p = spawn(cmd, args, {stdio: 'ignore', ...opts}); procs.push(p); return p; };
const cleanup = () => { for (const p of procs) try { process.kill(-p.pid); } catch { try { p.kill(); } catch {} } };
process.on('exit', cleanup);
const results = [];
const check = (name, ok, detail = '') => { results.push({name, ok, detail}); console.log(ok ? '✓' : '✗', name, detail); };
try {
  run('Xvfb', [':97', '-screen', '0', '1440x900x24'], {detached: true});
  run('python3', ['renderer/connector/bridge.py'], {detached: true});
  await sleep(1500);
  run('npx', ['electron', '.', '--remote-debugging-port=9333', '--user-data-dir=/tmp/s1/ud', '--no-sandbox'], {detached: true, env: {...process.env, DISPLAY: ':97'}});
  let browser;
  for (let i = 0; i < 60 && !browser; i++) { try { browser = await chromium.connectOverCDP('http://127.0.0.1:9333'); } catch { await sleep(500); } }
  let pc;
  for (let i = 0; i < 60 && !pc; i++) { pc = browser.contexts().flatMap((c) => c.pages()).find((p) => /index\.html/.test(p.url())); if (!pc) await sleep(500); }
  await pc.setViewportSize?.({width: 1440, height: 900}).catch(() => {});
  await pc.waitForFunction(() => window.__lznest?.S, null, {timeout: 30000});
  await sleep(1500); await pc.keyboard.press('Escape').catch(() => {});
  const svg = readFileSync('/tmp/s1/parche.svg', 'utf8');
  await pc.evaluate(async (text) => { await window.__lznest.importFiles([{name: 'parche.svg', kind: 'svg', text}]); }, svg);
  await sleep(800);
  await pc.evaluate(() => { const L = window.__lznest; const p = L.S.parts[0]; for (let i = 0; i < 5; i++) L.S.instances.push({part: p.id, x: 0, y: 0, rot: 0, sheet: -1}); });
  await pc.evaluate(() => window.__lznest.startNesting());
  await pc.waitForFunction(() => !window.__lznest.S.nesting && window.__lznest.S.instances.some((i) => i.sheet >= 0), null, {timeout: 60000});
  await pc.evaluate(async () => { await window.__lznest.machine.probe(); document.querySelector('#btnConnect').click(); });
  try { await pc.waitForFunction(() => window.__lznest.machine.machine?.connected && window.__lznest.machine.idle, null, {timeout: 30000}); } catch (e) { console.log('MSG', await pc.evaluate(() => [document.querySelector('#machineMsg').textContent, document.querySelector('#connTitle').textContent, JSON.stringify(window.__lznest.machine.machine)])); await pc.screenshot({path: OUT + '/fallo.png'}); throw e; }
  check('PC conectada al conector en SIMULACIÓN', await pc.evaluate(() => !!window.__lznest.machine.machine?.simulation));
  for (let i = 0; i < 5; i++) { const open = await pc.evaluate(() => { const d = document.querySelector('#modal'); if (!d.open) return false; [...document.querySelector('#modalActions').children].at(-1).click(); return true; }); if (!open) break; await sleep(300); }
  const KEY = 'pruebaetapa1clave0123456789';
  await pc.evaluate(async (k) => { const L = window.__lznest; L.S.settings.remote = {on: true, key: k, allowRun: true}; await L.applyRemote(); }, KEY);
  await sleep(800);
  await pc.screenshot({path: `${OUT}/pc-1440-conectada.png`});

  const ph = await chromium.launch({args: ['--no-proxy-server']});
  const phone = await ph.newPage({viewport: {width: 390, height: 844}, deviceScaleFactor: 2, hasTouch: true, isMobile: true});
  await phone.goto(`http://127.0.0.1:17850/#k=${KEY}`);
  try { await phone.waitForSelector('#bRun:not([disabled])', {timeout: 20000}); } catch (e) { await phone.screenshot({path: OUT + '/fallo-cel.png'}); console.log('MSG', await phone.evaluate(() => [document.body.innerText.slice(0, 600)])); throw e; }
  await sleep(800);
  await phone.screenshot({path: `${OUT}/cel-390-estado.png`});
  // Revisión: el celular muestra el resumen; no se mueve nada.
  const logBefore = await pc.evaluate(() => window.__lznest.machine.job);
  await phone.click('#bRun');
  await phone.waitForSelector('#rv[open]', {timeout: 30000});
  await sleep(400);
  await phone.screenshot({path: `${OUT}/cel-390-revisar.png`});
  check('Revisar en el celular no inicia nada', JSON.stringify(logBefore) === JSON.stringify(await pc.evaluate(() => window.__lznest.machine.job)));
  check('Iniciar deshabilitado hasta marcar «Estoy junto a la máquina»', await phone.$eval('#rvGo', (b) => b.disabled));
  // El diseño cambia en la PC después de revisar → la confirmación se invalida.
  await pc.evaluate(() => { const L = window.__lznest; const op = L.S.plan.operations.find((o) => o.enabled); op.speed = op.speed + 1; });
  await phone.click('label.present'); await phone.click('#rvGo');
  await phone.waitForFunction(() => /cambió/.test(document.querySelector('#rvMsg').textContent), null, {timeout: 30000});
  check('Cambio en la PC invalida la confirmación del celular', true, await phone.$eval('#rvMsg', (e) => e.textContent));
  await phone.screenshot({path: `${OUT}/cel-390-invalida.png`});
  await phone.click('#rvNo');
  // Revisar de nuevo y confirmar: un doble toque inicia una sola vez.
  await phone.click('#bRun'); await phone.waitForSelector('#rv[open]');
  await phone.click('label.present');
  await phone.evaluate(() => { document.querySelector('#rvGo').click(); document.querySelector('#rvGo').click(); });
  await pc.waitForFunction(() => window.__lznest.machine.job?.end && window.__lznest.machine.job.end.result !== 'rejected', null, {timeout: 60000});
  const job = await pc.evaluate(() => window.__lznest.machine.job);
  check('El celular inicia el trabajo revisado y la PC confirma su fin', job.source === 'phone' && job.end?.result === 'simulated', `${job.phase} · ${job.end?.result}`);
  await phone.waitForFunction(() => /terminad/i.test(document.querySelector('#banner').textContent), null, {timeout: 15000});
  await phone.screenshot({path: `${OUT}/cel-390-terminado.png`});
  const hist = await pc.evaluate(() => JSON.parse(localStorage.getItem('lznest-history-v1') || '[]').length);
  check('Historial: una sola entrada para el trabajo', hist === 1, `entradas ${hist}`);
  // Caso A en la app real: piezas encimadas → el celular recibe el error real.
  await pc.evaluate(() => { const L = window.__lznest, on = L.S.instances.filter((i) => i.sheet === L.S.sheet); on[1].x = on[0].x; on[1].y = on[0].y; L.view.redraw(); });
  await phone.click('#bRun');
  await phone.waitForFunction(() => /encimad/i.test(document.querySelector('#banner').textContent), null, {timeout: 30000});
  check('A · piezas encimadas: el celular muestra el rechazo real de la PC', true, await phone.$eval('#banner', (e) => e.textContent));
  await phone.screenshot({path: `${OUT}/cel-390-encimadas.png`});
  // Otros anchos del celular.
  for (const w of [360, 430]) { await phone.setViewportSize({width: w, height: 800}); await sleep(300); await phone.screenshot({path: `${OUT}/cel-${w}-estado.png`}); }
  await phone.setViewportSize({width: 844, height: 390}); await sleep(300); await phone.screenshot({path: `${OUT}/cel-844x390-horizontal.png`});
  const small = await phone.evaluate(() => [...document.querySelectorAll('button:not([hidden]), .b, select')].filter((b) => b.offsetParent && (b.getBoundingClientRect().height < 44)).map((b) => b.id || b.textContent.trim().slice(0, 20)));
  check('Celular: controles visibles de al menos 44 px de alto', small.length === 0, small.join(', '));
  await ph.close();
} catch (e) { console.error('ERROR', e); check('sin errores', false, e.message); }
finally { console.log(JSON.stringify(results)); cleanup(); process.exit(0); }
