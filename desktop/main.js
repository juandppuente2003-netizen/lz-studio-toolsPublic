'use strict';
/**
 * LZ Nest — proceso principal.
 *
 * - Sirve la interfaz desde app://local (sin servidor, sin red).
 * - Habla con el conector K40 ya instalado (127.0.0.1:17840) con su código guardado en
 *   %LOCALAPPDATA%\LZStudioTools\K40\pairing.json. No modifica el conector.
 * - Nada aquí mueve la máquina por sí solo: solo reenvía lo que la interfaz pide tras un clic.
 */
const {app, BrowserWindow, ipcMain, dialog, protocol, net, shell, Menu, session} = require('electron');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const {spawn} = require('node:child_process');
const {pathToFileURL} = require('node:url');

const PORT = 17840;
// Origen que el conector ya acepta (el de la web oficial): no hace falta cambiar el conector.
const ORIGIN = 'https://www.lzstudiotools.com';
const CONNECTOR_ZIP = 'https://raw.githubusercontent.com/juandppuente2003-netizen/lz-studio-toolsPublic/main/connectors/k40/LZ-K40-Windows.zip?v=0.7.4';
const RENDERER = path.join(__dirname, 'renderer');

protocol.registerSchemesAsPrivileged([{scheme: 'app', privileges: {standard: true, secure: true, supportFetchAPI: true}}]);

function k40Folder() {
  const base = process.platform === 'win32' ? (process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local')) : (process.env.XDG_CONFIG_HOME || path.join(app.getPath('home'), '.config'));
  return path.join(base, 'LZStudioTools', 'K40');
}
function readToken() {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(k40Folder(), 'pairing.json'), 'utf8'));
    return typeof data.token === 'string' && /^[A-Za-z0-9_-]{40,100}$/.test(data.token) ? data.token : null;
  } catch { return null; }
}

/** Petición al conector. Host y Origin exactos: el conector rechaza cualquier otro. */
function bridge(route, body, timeout) {
  return new Promise((resolve) => {
    const token = readToken();
    if (!token) return resolve({ok: false, status: 0, data: {error: 'No se encontró el código del conector en esta computadora. Instala el conector K40 (una vez) y vuelve a intentar.'}, missing: 'token'});
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({host: '127.0.0.1', port: PORT, path: route, method: payload ? 'POST' : 'GET', timeout,
      headers: {Host: `127.0.0.1:${PORT}`, Origin: ORIGIN, Authorization: 'Bearer ' + token, ...(payload ? {'Content-Type': 'application/json', 'Content-Length': payload.length} : {})}}, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let data = {};
        try { data = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { data = {error: 'Respuesta no válida del conector.'}; }
        resolve({ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data});
      });
    });
    req.on('timeout', () => { req.destroy(Object.assign(new Error('timeout'), {code: 'TIMEOUT'})); });
    req.on('error', (e) => resolve({ok: false, status: 0, data: {error: e.code === 'TIMEOUT' ? 'El conector no respondió a tiempo.' : 'El conector no está iniciado en esta computadora.'}, offline: e.code !== 'TIMEOUT', timeout: e.code === 'TIMEOUT'}));
    if (payload) req.write(payload);
    req.end();
  });
}

const ALLOWED = new Set(['/health', '/status', '/connect', '/disconnect', '/prepare', '/run', '/cancel', '/pause', '/resume', '/recover', '/continue', '/acknowledge', '/motion']);

function connectorInstall() {
  const folder = path.join(k40Folder(), 'connector');
  const pythonw = path.join(folder, '.venv', 'Scripts', 'pythonw.exe'), script = path.join(folder, 'background.pyw');
  return {folder, pythonw, script, installed: fs.existsSync(pythonw) && fs.existsSync(script)};
}


/* ------------------------------------------------------------ apartados de la web (Box, Gorras, Termos…) */
// Se cargan en vivo desde lzstudiotools.com: cada mejora de la web llega sola, sin reinstalar.
const SITE = /^https:\/\/(www\.)?lzstudiotools\.com(\/|$)/;
const SITE_PARTITION = 'persist:lzsite';
const siteDownloads = new Set();
function setupSite() {
  const ses = session.fromPartition(SITE_PARTITION);
  // Permisos (portapapeles, red local para el conector K40…) solo para la web oficial.
  ses.setPermissionRequestHandler((_wc, permission, cb, details) => cb(SITE.test(details.requestingUrl || '') && !['geolocation', 'media', 'openExternal'].includes(permission)));
  ses.setPermissionCheckHandler((_wc, permission, origin) => SITE.test(origin || '') && !['geolocation', 'media'].includes(permission));
  ses.on('will-download', (_e, item) => {
    const dir = app.getPath('downloads'), name = item.getFilename().replace(/[<>:"/\\|?*]/g, '_') || 'archivo';
    const ext = path.extname(name), base = path.basename(name, ext);
    let target = path.join(dir, name);
    for (let i = 1; fs.existsSync(target); i++) target = path.join(dir, `${base} (${i})${ext}`);
    item.setSavePath(target);
    item.once('done', (_ev, state) => {
      if (state === 'completed') siteDownloads.add(target);
      win?.webContents.send('site:download', {path: target, name: path.basename(target), state});
    });
  });
  app.on('web-contents-created', (_e, contents) => {
    if (contents.getType() !== 'webview') return;
    contents.setWindowOpenHandler(({url}) => {
      if (SITE.test(url)) contents.loadURL(url);
      else if (/^https:\/\//.test(url)) shell.openExternal(url);
      return {action: 'deny'};
    });
  });
}

/* ------------------------------------------------------------ actualizaciones desde GitHub */
const REPO = 'juandppuente2003-netizen/lz-studio-toolsPublic';
let update = {state: 'idle'};
const sendUpdate = () => win?.webContents.send('update:status', update);
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
async function getJson(url) {
  const r = await net.fetch(url, {headers: {'User-Agent': 'LZ-Nest', Accept: 'application/vnd.github+json'}});
  if (!r.ok) throw new Error('GitHub respondió ' + r.status);
  return r.json();
}
/** Busca la versión más nueva (etiquetas nest-vX.Y.Z), la descarga y comprueba su SHA-256. No instala sola. */
async function checkUpdates() {
  if (!app.isPackaged || ['checking', 'downloading', 'ready'].includes(update.state)) return update;
  update = {state: 'checking'}; sendUpdate();
  try {
    const releases = await getJson(`https://api.github.com/repos/${REPO}/releases?per_page=20`);
    const rel = releases.filter((r) => !r.draft && !r.prerelease && /^nest-v\d+\.\d+\.\d+$/.test(r.tag_name))
      .sort((a, b) => (newer(a.tag_name.slice(6), b.tag_name.slice(6)) ? -1 : 1))[0];
    const version = rel?.tag_name.slice(6);
    if (!rel || !newer(version, app.getVersion())) { update = {state: 'current', version: app.getVersion()}; sendUpdate(); return update; }
    const exe = rel.assets.find((a) => /instalador\.exe$/i.test(a.name)), sum = rel.assets.find((a) => /\.sha256$/i.test(a.name));
    if (!exe || !sum) throw new Error('La versión publicada está incompleta.');
    const expected = (await (await net.fetch(sum.browser_download_url)).text()).trim().split(/\s+/)[0].toLowerCase();
    const target = path.join(os.tmpdir(), `LZ-Nest-${version}-instalador.exe`);
    update = {state: 'downloading', version, percent: 0, notes: rel.body || ''}; sendUpdate();
    const r = await net.fetch(exe.browser_download_url);
    if (!r.ok) throw new Error('No se pudo descargar (' + r.status + ').');
    const total = Number(r.headers.get('content-length')) || exe.size, hash = crypto.createHash('sha256'), out = fs.createWriteStream(target);
    let got = 0, last = 0;
    const reader = r.body.getReader();
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      hash.update(value); got += value.length;
      if (!out.write(Buffer.from(value))) await new Promise((res) => out.once('drain', res));
      const pct = Math.floor(got * 100 / total);
      if (pct !== last) { last = pct; update.percent = pct; sendUpdate(); }
    }
    await new Promise((res, rej) => out.end((e) => (e ? rej(e) : res())));
    if (hash.digest('hex') !== expected) { fs.rmSync(target, {force: true}); throw new Error('La descarga no coincide con la firma publicada; se descartó.'); }
    update = {state: 'ready', version, file: target, notes: rel.body || ''}; sendUpdate();
  } catch (e) { update = {state: 'error', error: e.message}; sendUpdate(); }
  return update;
}
function installUpdate() {
  if (update.state !== 'ready' || !fs.existsSync(update.file)) return false;
  // Instalación silenciosa: el instalador cierra la app, reemplaza archivos y la vuelve a abrir.
  spawn(update.file, ['/S'], {detached: true, stdio: 'ignore'}).unref();
  if (win) win.__closing = true;
  app.quit();
  return true;
}

let win = null;
function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1100, minHeight: 680, backgroundColor: '#0f1216', show: false, title: 'LZ Nest',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, webviewTag: true},
  });
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  // Enlaces externos en el navegador; la app nunca navega fuera de sí misma.
  win.webContents.setWindowOpenHandler(({url}) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return {action: 'deny'}; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://local/')) e.preventDefault(); });
  // Solo se permiten vistas de la web oficial, sin acceso a Node y en su propia sesión.
  win.webContents.on('will-attach-webview', (e, prefs, params) => {
    delete prefs.preload; prefs.nodeIntegration = false; prefs.contextIsolation = true; prefs.sandbox = true;
    if (!SITE.test(params.src || '') || params.partition !== SITE_PARTITION) e.preventDefault();
  });
  // Si la interfaz deja de responder, la ventana se puede cerrar igual.
  win.webContents.on('render-process-gone', () => { win.__closing = true; });
  win.on('close', (e) => {
    if (win.__closing) return;
    e.preventDefault();
    win.webContents.send('app:before-close');
  });
  win.loadURL('app://local/index.html');
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    const file = path.normalize(path.join(RENDERER, decodeURIComponent(url.pathname)));
    if (!file.startsWith(RENDERER)) return new Response('no', {status: 403});
    return net.fetch(pathToFileURL(file).toString()).then((r) => {
      const headers = new Headers(r.headers);
      headers.set('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; worker-src 'self' blob:; connect-src 'self' blob: data:");
      if (file.endsWith('.js')) headers.set('Content-Type', 'text/javascript');
      return new Response(r.body, {status: r.status, headers});
    });
  });

  ipcMain.handle('k40:request', async (_e, route, body) => {
    if (!ALLOWED.has(route)) return {ok: false, status: 0, data: {error: 'Ruta no permitida.'}};
    return bridge(route, body, route === '/prepare' ? 180000 : 12000);
  });
  ipcMain.handle('k40:info', () => { const c = connectorInstall(); return {installed: c.installed, folder: c.folder, token: !!readToken(), platform: process.platform, download: CONNECTOR_ZIP}; });
  // Solo inicia el proceso del conector ya instalado (igual que el inicio con Windows). No mueve nada.
  ipcMain.handle('k40:start', async () => {
    const c = connectorInstall();
    if (!c.installed) return {ok: false, error: 'El conector no está instalado en esta computadora.'};
    const child = spawn(c.pythonw, [c.script], {cwd: c.folder, detached: true, stdio: 'ignore', windowsHide: true});
    child.unref();
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      const h = await bridge('/health', undefined, 1500);
      if (h.ok) return {ok: true, health: h.data};
    }
    return {ok: false, error: 'El conector no respondió. Revisa connector.log en ' + c.folder};
  });
  ipcMain.handle('k40:download', () => shell.openExternal(CONNECTOR_ZIP));

  ipcMain.handle('file:openSvg', async () => {
    const r = await dialog.showOpenDialog(win, {title: 'Importar diseños', properties: ['openFile', 'multiSelections'], filters: [{name: 'Diseños', extensions: ['svg', 'png', 'jpg', 'jpeg']}]});
    if (r.canceled) return [];
    return r.filePaths.map(readDesignFile).filter(Boolean);
  });
  ipcMain.handle('file:readPaths', (_e, paths) => (Array.isArray(paths) ? paths : []).slice(0, 50).map(readDesignFile).filter(Boolean));
  ipcMain.handle('file:openProject', async () => {
    const r = await dialog.showOpenDialog(win, {title: 'Abrir proyecto', properties: ['openFile'], filters: [{name: 'Proyecto LZ Nest', extensions: ['lznest']}]});
    if (r.canceled) return null;
    return {path: r.filePaths[0], text: fs.readFileSync(r.filePaths[0], 'utf8')};
  });
  ipcMain.handle('file:saveProject', async (_e, text, current, saveAs) => {
    let target = current && !saveAs ? current : null;
    if (!target) {
      const r = await dialog.showSaveDialog(win, {title: 'Guardar proyecto', defaultPath: 'proyecto.lznest', filters: [{name: 'Proyecto LZ Nest', extensions: ['lznest']}]});
      if (r.canceled) return null;
      target = r.filePath;
    }
    const tmp = target + '.tmp';
    fs.writeFileSync(tmp, text, 'utf8'); fs.renameSync(tmp, target);
    return target;
  });
  ipcMain.handle('file:exportSvg', async (_e, text, name) => {
    const r = await dialog.showSaveDialog(win, {title: 'Exportar SVG', defaultPath: name || 'hoja.svg', filters: [{name: 'SVG', extensions: ['svg']}]});
    if (r.canceled) return null;
    fs.writeFileSync(r.filePath, text, 'utf8');
    return r.filePath;
  });
  // Copia de seguridad automática (local, en esta computadora).
  const autosave = path.join(app.getPath('userData'), 'sesion.lznest');
  ipcMain.handle('session:save', (_e, text) => { const tmp = autosave + '.tmp'; fs.writeFileSync(tmp, text, 'utf8'); fs.renameSync(tmp, autosave); return true; });
  ipcMain.handle('session:load', () => { try { return fs.readFileSync(autosave, 'utf8'); } catch { return null; } });
  ipcMain.handle('app:close', () => { if (win) { win.__closing = true; win.close(); } });
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('update:check', () => checkUpdates());
  ipcMain.handle('update:get', () => update);
  ipcMain.handle('update:install', () => installUpdate());
  // Archivos bajados desde Box u otros apartados: solo los que bajó esta sesión.
  ipcMain.handle('site:readDownload', (_e, p) => (siteDownloads.has(p) ? readDesignFile(p) : null));
  ipcMain.handle('site:showFile', (_e, p) => { if (siteDownloads.has(p)) shell.showItemInFolder(p); });
  setupSite();
  // Revisa al abrir y cada 6 horas.
  setTimeout(checkUpdates, 8000);
  setInterval(checkUpdates, 6 * 3600 * 1000);

  createWindow();
});
app.on('window-all-closed', () => app.quit());

function readDesignFile(p) {
  try {
    const ext = path.extname(p).toLowerCase(), stat = fs.statSync(p);
    if (stat.size > 25 * 1024 * 1024) return {name: path.basename(p), error: 'El archivo supera 25 MB.'};
    if (ext === '.svg') return {name: path.basename(p), kind: 'svg', text: fs.readFileSync(p, 'utf8')};
    if (['.png', '.jpg', '.jpeg'].includes(ext)) return {name: path.basename(p), kind: 'image', dataUrl: `data:image/${ext === '.png' ? 'png' : 'jpeg'};base64,` + fs.readFileSync(p).toString('base64')};
    return {name: path.basename(p), error: 'Formato no compatible.'};
  } catch (e) { return {name: path.basename(p), error: 'No se pudo leer el archivo.'}; }
}
