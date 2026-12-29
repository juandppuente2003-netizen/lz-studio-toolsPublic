'use strict';
/**
 * LZ Nest · Fibra — parte del proceso principal (la carga main.js).
 * Ventana propia («LZ Nest · Fibra») con almacenamiento separado (partición persist:lzfiber), su propio conector
 * (127.0.0.1:17841, carpeta userData/fiber) y su propio Python. La ventana y el conector de la K40 no cambian.
 * Nada aquí mueve el galvo ni enciende la luz o el láser por sí solo: solo reenvía lo que la interfaz pide tras un clic.
 * Va dentro de renderer/ para llegar con las actualizaciones de código.
 */
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const {spawn} = require('node:child_process');

const PORT = 17841, PARTITION = 'persist:lzfiber';
const ROUTES = new Set(['/health', '/status', '/connect', '/disconnect', '/light', '/light-stop', '/prepare', '/run', '/cancel', '/pause', '/resume', '/recover', '/rotary', '/shutdown']);
const BUSY = new Set(['running', 'lighting', 'paused', 'cancelling']);

function setup({app, BrowserWindow, ipcMain, dialog, session, shell, ROOT, appHandler, logLine, findPython, runCmd, iconPath, mainWindow}) {
  let win = null, proc = null, lastState = 'idle', lastConnected = false;
  const root = () => path.join(app.getPath('userData'), 'fiber');
  const connector = () => path.join(ROOT, 'renderer', 'fiber-connector');
  const token = () => { try { return fs.readFileSync(path.join(root(), 'token.txt'), 'utf8').trim(); } catch { return ''; } };
  const prep = (t) => { try { win?.webContents.send('k40:prep', t); } catch {} };
  const alive = () => !!win && !win.isDestroyed();
  const fromFiber = (e) => alive() && e?.sender === win.webContents;

  function request(route, body, timeout = 12000) {
    return new Promise((resolve) => {
      if (!ROUTES.has(route)) return resolve({ok: false, status: 0, data: {error: 'Ruta no permitida.'}});
      const t = token();
      if (!t) return resolve({ok: false, status: 0, offline: true, data: {error: 'El conector de la fibra no está iniciado. Pulsa Conectar.'}});
      const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
      const req = http.request({host: '127.0.0.1', port: PORT, path: route, method: payload ? 'POST' : 'GET', timeout,
        headers: {Host: `127.0.0.1:${PORT}`, Authorization: 'Bearer ' + t, ...(payload ? {'Content-Type': 'application/json', 'Content-Length': payload.length} : {})}}, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          let data = {};
          try { data = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { data = {error: 'Respuesta no válida del conector de fibra.'}; }
          if (data && typeof data.state === 'string') { lastState = data.state; lastConnected = !!data.connected; }
          resolve({ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data});
        });
      });
      req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), {code: 'TIMEOUT'})));
      req.on('error', (e) => resolve({ok: false, status: 0, offline: true, data: {error: e.code === 'TIMEOUT' ? 'El conector de la fibra no respondió a tiempo.' : 'El conector de la fibra no está iniciado. Pulsa Conectar.'}}));
      if (payload) req.write(payload);
      req.end();
    });
  }
  const version = () => { try { return JSON.parse(fs.readFileSync(path.join(connector(), 'version.json'), 'utf8')).version; } catch { return null; } };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** Prepara Python (venv propio en userData/fiber) e instala galvoplotter, pyusb y libusb-package. Una sola vez. */
  async function ensureRuntime() {
    const src = connector(), base = root(), venv = path.join(base, 'venv'), appDir = path.join(base, 'app');
    const w32 = process.platform === 'win32';
    const pyw = w32 ? path.join(venv, 'Scripts', 'pythonw.exe') : path.join(venv, 'bin', 'python3'), py = w32 ? path.join(venv, 'Scripts', 'python.exe') : path.join(venv, 'bin', 'python3');
    const req = fs.readFileSync(path.join(src, 'requirements.txt'), 'utf8'), stampFile = path.join(venv, 'lz-requirements.txt');
    fs.mkdirSync(base, {recursive: true});
    let stamp = ''; try { stamp = fs.readFileSync(stampFile, 'utf8'); } catch {}
    if (!fs.existsSync(pyw) || stamp !== req) {
      prep('Preparando el conector de la fibra (solo la primera vez, 1 a 3 minutos)…');
      const python = await findPython();
      if (!python) throw Object.assign(Error('Falta Python en esta computadora (se instala una sola vez). Descárgalo de python.org, marca «Add python.exe to PATH» y vuelve a pulsar Conectar.'), {code: 'NOPYTHON'});
      if (!fs.existsSync(py)) { const r = await runCmd(python[0], [...python[1], '-m', 'venv', venv]); if (r.code !== 0) throw Error('No se pudo preparar Python para la fibra: ' + r.out.slice(-300)); }
      prep('Descargando los componentes de la fibra (solo la primera vez)…');
      const r = await runCmd(py, ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', path.join(src, 'requirements.txt')]);
      if (r.code !== 0) throw Error('No se pudieron instalar los componentes de la fibra (¿hay internet?): ' + r.out.slice(-300));
      fs.writeFileSync(stampFile, req);
    }
    fs.mkdirSync(appDir, {recursive: true});
    // Solo archivos (nunca carpetas como __pycache__).
    for (const e of fs.readdirSync(src, {withFileTypes: true})) if (e.isFile() && !/\.pyc$/i.test(e.name)) fs.copyFileSync(path.join(src, e.name), path.join(appDir, e.name));
    return {pyw, appDir};
  }

  async function healthy() { const h = await request('/health', undefined, 1500); return h.ok ? h.data : null; }
  /** Abre el conector (no abre el USB ni enciende nada). */
  async function ensure() {
    const want = version();
    try {
      let h = await healthy();
      if (h && h.bridgeVersion === want) return {ok: true, health: h};
      if (h) { // versión anterior: se cierra solo si está libre
        const st = await request('/status');
        if (st.ok && BUSY.has(st.data.state)) return {ok: false, error: 'El conector de la fibra tiene una operación activa. Termínala o cancélala.'};
        await request('/shutdown', {}); for (let i = 0; i < 40 && (await healthy()); i++) await sleep(250);
      }
      const env = {...process.env, LZ_FIBER_HOME: root()};
      if (process.platform !== 'win32' && process.env.LZ_EMBED_TEST) {
        // Pruebas automáticas: el conector en SIMULACIÓN (sin --usb), desde la carpeta de la app.
        proc = spawn('python3', [path.join(connector(), 'fiber_bridge.py')], {env, detached: true, stdio: 'ignore'});
      } else if (process.platform === 'win32') {
        const rt = await ensureRuntime();
        prep('Abriendo el conector de la fibra…');
        proc = spawn(rt.pyw, [path.join(rt.appDir, 'background_fiber.pyw')], {cwd: rt.appDir, env, detached: true, stdio: 'ignore', windowsHide: true});
      } else return {ok: false, error: 'El conector de la fibra es para Windows.'};
      proc.on('error', () => {}); proc.unref();
      for (let i = 0; i < 80; i++) { await sleep(250); h = await healthy(); if (h) return {ok: true, health: h}; }
      return {ok: false, error: 'El conector de la fibra no respondió. Revisa connector.log en ' + root()};
    } catch (e) {
      logLine?.('fibra', e.message);
      return {ok: false, error: e.message, code: e.code};
    } finally { prep(''); }
  }

  function open() {
    if (alive()) { if (win.isMinimized()) win.restore(); win.focus(); return true; }
    const ses = session.fromPartition(PARTITION);
    try { ses.protocol.handle('app', appHandler); } catch { /* ya registrado */ }
    win = new BrowserWindow({
      width: 1440, height: 900, minWidth: 1100, minHeight: 680, backgroundColor: '#0f1216', show: false, title: 'LZ Nest · Fibra', icon: iconPath,
      webPreferences: {preload: path.join(ROOT, 'preload.js'), partition: PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, webviewTag: false},
    });
    win.once('ready-to-show', () => {
      win.maximize(); win.show();
      const t = /^(\d+)x(\d+)$/.exec(process.env.LZ_TEST_WINDOW || ''); if (t) win.setBounds({x: 0, y: 0, width: Number(t[1]), height: Number(t[2])});
    });
    win.webContents.setWindowOpenHandler(({url}) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return {action: 'deny'}; });
    win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://local/')) e.preventDefault(); });
    win.webContents.on('render-process-gone', (_e, d) => { win.__closing = true; logLine?.('crash', `Fibra: la interfaz se cerró: ${d?.reason}`); });
    // Paro: Esc dos veces seguidas en la ventana de la fibra cancela su trabajo (o apaga la luz roja).
    let lastEsc = 0;
    win.webContents.on('before-input-event', (_e, input) => {
      if (input.type !== 'keyDown' || input.key !== 'Escape') return;
      const now = Date.now(); if (now - lastEsc < 700) { win?.webContents.send('app:emergency'); lastEsc = 0; } else lastEsc = now;
    });
    win.on('close', (e) => { if (win.__closing) return; e.preventDefault(); win.webContents.send('app:before-close'); });
    win.on('closed', () => { win = null; });
    win.loadURL('app://local/index.html?machine=fiber');
    return true;
  }
  function close() { if (alive()) { win.__closing = true; win.close(); } }

  /** Lee el markcfg7 elegido y busca el COR junto a él (o en su carpeta «cor»), por el nombre que trae el markcfg7. */
  async function pickConfig() {
    const r = await dialog.showOpenDialog(win || undefined, {title: 'Elegir el markcfg7 de EZCAD2 (carpeta «plug»)', properties: ['openFile'], filters: [{name: 'Configuración de EZCAD2', extensions: ['*']}]});
    if (r.canceled || !r.filePaths[0]) return null;
    const f = r.filePaths[0], st = fs.statSync(f);
    if (st.size > 2 * 1024 * 1024) return {error: 'El archivo es demasiado grande para ser un markcfg7.'};
    const text = fs.readFileSync(f, 'utf8');
    const corName = (/^CORFILE=(.*)$/mi.exec(text)?.[1] || '').trim().split(/[\\/]/).pop();
    let cor = null;
    if (corName) {
      const dir = path.dirname(f), cands = [path.join(dir, corName), path.join(dir, '..', corName), path.join(dir, '..', 'cor', corName), path.join(dir, 'cor', corName)];
      for (const c of cands) { try { if (fs.statSync(c).size < 2e6) { cor = {name: path.basename(c), b64: fs.readFileSync(c).toString('base64')}; break; } } catch {} }
    }
    return {name: path.basename(f), text, corName: corName || null, cor};
  }
  async function pickCor() {
    const r = await dialog.showOpenDialog(win || undefined, {title: 'Elegir el archivo de corrección de lente (.cor)', properties: ['openFile'], filters: [{name: 'Corrección de lente', extensions: ['cor']}]});
    if (r.canceled || !r.filePaths[0]) return null;
    const f = r.filePaths[0]; if (fs.statSync(f).size > 2e6) return {error: 'Archivo demasiado grande para un COR.'};
    return {name: path.basename(f), b64: fs.readFileSync(f).toString('base64')};
  }

  ipcMain.handle('fiber:open', () => open());
  ipcMain.handle('fiber:focusK40', () => { const m = mainWindow(); if (m && !m.isDestroyed()) { if (m.isMinimized()) m.restore(); m.focus(); } return true; });
  ipcMain.handle('fiber:pickConfig', (e) => (fromFiber(e) ? pickConfig() : null));
  ipcMain.handle('fiber:pickCor', (e) => (fromFiber(e) ? pickCor() : null));

  return {
    fromFiber, open, close, request, ensure,
    info: () => ({installed: true, embedded: version(), platform: process.platform, folder: root(), token: !!token(), machine: 'fiber'}),
    busy: () => lastConnected && BUSY.has(lastState),
    sessionFile: () => path.join(app.getPath('userData'), 'fibra-sesion.lznest'),
    prefsFile: () => path.join(app.getPath('userData'), 'fibra-ajustes.json'),
    /** Al cerrar la app: si la fibra está libre, se libera el USB (nunca se corta un trabajo en curso). */
    async release() { try { const st = await request('/status', undefined, 1500); if (st.ok && st.data.connected && !BUSY.has(st.data.state)) await request('/disconnect', {}, 2500); } catch {} },
    get window() { return win; },
  };
}
module.exports = {setup, PORT, PARTITION};
