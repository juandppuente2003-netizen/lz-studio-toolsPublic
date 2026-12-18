// Arranque común de las pruebas de punta a punta: Xvfb + conector en SIMULACIÓN (sin --usb) + LZ Nest por CDP.
import {spawn} from 'node:child_process';
import {mkdirSync, readFileSync} from 'node:fs';
import {chromium} from '/opt/npm-tools/node_modules/playwright/index.mjs';
export {chromium};
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function launch({out, display = ':97', port = 9333, ud = '/tmp/e2e-ud', size = [1440, 900], bridge = true, scale = 1} = {}) {
  mkdirSync(out, {recursive: true});
  const procs = [];
  const run = (cmd, args, opts = {}) => { const p = spawn(cmd, args, {stdio: 'ignore', detached: true, ...opts}); procs.push(p); return p; };
  const cleanup = () => { for (const p of procs) try { process.kill(-p.pid); } catch {} };
  process.on('exit', cleanup);
  run('Xvfb', [display, '-screen', '0', `${size[0]}x${size[1]}x24`]);
  if (bridge) run('python3', ['renderer/connector/bridge.py']);
  await sleep(1500);
  run('npx', ['electron', '.', `--remote-debugging-port=${port}`, `--user-data-dir=${ud}`, '--no-sandbox', `--force-device-scale-factor=${scale}`], {env: {...process.env, DISPLAY: display, LZ_TEST_WINDOW: `${Math.round(size[0] / scale)}x${Math.round(size[1] / scale)}`}});
  let browser;
  for (let i = 0; i < 60 && !browser; i++) { try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); } catch { await sleep(500); } }
  let pc;
  for (let i = 0; i < 60 && !pc; i++) { pc = browser.contexts().flatMap((c) => c.pages()).find((p) => /index\.html/.test(p.url())); if (!pc) await sleep(500); }
  await pc.waitForFunction(() => window.__lznest?.S, null, {timeout: 30000});
  await sleep(1200);
  return {pc, browser, cleanup};
}
export async function closeModals(pc) {
  // Los avisos de inicio (novedades, abrir el último trabajo) pueden aparecer uno tras otro: se espera a que no quede ninguno.
  for (let quiet = 0, i = 0; quiet < 3 && i < 30; i++) {
    const open = await pc.evaluate(() => { const d = document.querySelector('#modal'); if (!d?.open) return false; [...document.querySelector('#modalActions').children].at(0).click(); return true; });
    quiet = open ? 0 : quiet + 1; await sleep(open ? 300 : 600);
  }
}
export async function importSvg(pc, name, text, copies = 0) {
  await pc.evaluate(async ([n, t, c]) => { const L = window.__lznest; await L.importFiles([{name: n, kind: 'svg', text: t}]); const p = L.S.parts.at(-1); for (let i = 0; i < c; i++) L.S.instances.push({part: p.id, x: 0, y: 0, rot: 0, sheet: -1}); }, [name, text, copies]);
}
export async function connectSim(pc) {
  await pc.evaluate(async () => { await window.__lznest.machine.probe(); document.querySelector('#btnConnect').click(); });
  await pc.waitForFunction(() => window.__lznest.machine.machine?.connected && window.__lznest.machine.idle, null, {timeout: 30000});
}
export function results() {
  const list = [];
  return {list, check(name, ok, detail = '') { list.push({name, ok: !!ok, detail}); console.log(ok ? '✓' : '✗', name, detail); }};
}
export const svgFile = (p) => readFileSync(p, 'utf8');
