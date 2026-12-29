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
const CONNECTOR_ZIP = 'https://raw.githubusercontent.com/juandppuente2003-netizen/lz-studio-toolsPublic/main/connectors/k40/LZ-K40-Windows.zip?v=0.7.6';
// Código activo: el del instalador o uno más nuevo descargado sin instalador (ver boot.js).
const CODE = global.__LZ_CODE || {root: __dirname, version: app.getVersion(), bundled: app.getVersion(), file: null};
const ROOT = CODE.root, VERSION = CODE.version;
const RENDERER = path.join(ROOT, 'renderer');

protocol.registerSchemesAsPrivileged([
  {scheme: 'app', privileges: {standard: true, secure: true, supportFetchAPI: true}},
  // Copia local de lzstudiotools.com: funciona sin internet.
  {scheme: 'lzweb', privileges: {standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true}},
]);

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

const ALLOWED = new Set(['/health', '/status', '/connect', '/disconnect', '/prepare', '/run', '/cancel', '/pause', '/resume', '/recover', '/continue', '/acknowledge', '/motion', '/pulse']);

function connectorInstall() {
  const folder = path.join(k40Folder(), 'connector');
  const pythonw = path.join(folder, '.venv', 'Scripts', 'pythonw.exe'), script = path.join(folder, 'background.pyw');
  return {folder, pythonw, script, installed: fs.existsSync(pythonw) && fs.existsSync(script)};
}


/* ------------------------------------------------------------ conector integrado (un clic, como K40 Whisperer)
 * El conector viene dentro de la app (carpeta renderer/connector/). Al pulsar Conectar, LZ Nest:
 *  1. si ya responde un conector de la misma versión, lo usa;
 *  2. si responde uno viejo y está libre, lo cierra (/shutdown, igual que su instalador);
 *  3. la primera vez prepara su Python (venv + paquetes) en la carpeta de la app;
 *  4. lo abre en segundo plano (sin consola) y espera a que responda.
 * Nunca abre el USB ni mueve la máquina: eso solo pasa con /connect, que pide el usuario.
 * Al cerrar la app se cierra el conector si no hay trabajo (si hay, sigue para no cortar el trabajo).
 */
const k40Root = () => path.join(app.getPath('userData'), 'k40');
// Va dentro de renderer/ para que llegue con las actualizaciones de código (solo se aceptan esas rutas).
const bundledConnector = () => path.join(ROOT, 'renderer', 'connector');
let embedded = null; // proceso que abrió esta app
const sendPrep = (text) => { try { win?.webContents.send('k40:prep', text); } catch {} };
function runCmd(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    let out = '';
    let child;
    try { child = spawn(cmd, args, {windowsHide: true, ...opts}); } catch (e) { resolve({code: -1, out: String(e.message)}); return; }
    child.stdout?.on('data', (d) => { out += d; if (out.length > 200000) out = out.slice(-100000); });
    child.stderr?.on('data', (d) => { out += d; if (out.length > 200000) out = out.slice(-100000); });
    child.on('error', (e) => resolve({code: -1, out: out + String(e.message)}));
    child.on('close', (code) => resolve({code, out}));
  });
}
async function findPython() {
  for (const [cmd, pre] of [['py', ['-3']], ['python', []], ['python3', []]]) {
    const r = await runCmd(cmd, [...pre, '-c', 'import sys;print(sys.version_info[0]*100+sys.version_info[1])']);
    if (r.code === 0 && Number(r.out.trim().split(/\s+/).pop()) >= 310) return [cmd, pre];
  }
  return null;
}
function embeddedVersion() { try { return JSON.parse(fs.readFileSync(path.join(bundledConnector(), 'version.json'), 'utf8')).version; } catch { return null; } }
async function ensureRuntime() {
  const src = bundledConnector(), root = k40Root(), venv = path.join(root, 'venv'), appDir = path.join(root, 'app');
  const win32 = process.platform === 'win32';
  const pyw = win32 ? path.join(venv, 'Scripts', 'pythonw.exe') : path.join(venv, 'bin', 'python3'), py = win32 ? path.join(venv, 'Scripts', 'python.exe') : path.join(venv, 'bin', 'python3');
  const req = fs.readFileSync(path.join(src, 'requirements.txt'), 'utf8'), stampFile = path.join(venv, 'lz-requirements.txt');
  fs.mkdirSync(root, {recursive: true});
  let stamp = ''; try { stamp = fs.readFileSync(stampFile, 'utf8'); } catch {}
  if (!fs.existsSync(pyw) || stamp !== req) {
    sendPrep('Preparando el conector (solo la primera vez, 1 a 3 minutos)…');
    const python = await findPython();
    if (!python) throw Object.assign(Error('Falta Python en esta computadora (se instala una sola vez). Descárgalo de python.org, marca «Add python.exe to PATH» al instalar y vuelve a pulsar Conectar.'), {code: 'NOPYTHON'});
    if (!fs.existsSync(py)) {
      const r = await runCmd(python[0], [...python[1], '-m', 'venv', venv]);
      if (r.code !== 0) throw Error('No se pudo preparar Python para el conector: ' + r.out.slice(-300));
    }
    sendPrep('Descargando los componentes del conector (solo la primera vez)…');
    const r = await runCmd(py, ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', path.join(src, 'requirements.txt')]);
    if (r.code !== 0) throw Error('No se pudieron instalar los componentes del conector (¿hay internet?): ' + r.out.slice(-300));
    fs.writeFileSync(stampFile, req);
  }
  // Código del conector: se copia de la app (cambia con cada actualización de LZ Nest).
  fs.mkdirSync(appDir, {recursive: true});
  // Solo archivos del conector; carpetas como __pycache__ se omiten (copiarlas como archivo falla en Windows con EPERM).
  for (const e of fs.readdirSync(src, {withFileTypes: true})) if (e.isFile() && !/\.pyc$/i.test(e.name)) fs.copyFileSync(path.join(src, e.name), path.join(appDir, e.name));
  return {pyw, script: path.join(appDir, 'background.pyw'), cwd: appDir};
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function healthy(timeout = 1500) { const h = await bridge('/health', undefined, timeout); return h.ok ? h.data : null; }
async function startEmbedded() {
  const want = embeddedVersion();
  if (!want) return {ok: false, error: 'Esta versión de LZ Nest no trae el conector integrado.'};
  if (process.platform !== 'win32' && !process.env.LZ_EMBED_TEST) return {ok: false, error: 'El conector integrado es para Windows.'};
  try {
    let h = await healthy();
    if (h && h.bridgeVersion === want) return {ok: true, health: h};
    if (h || (await bridge('/health', undefined, 1500)).timeout) {
      // Uno anterior (o trabado) ocupa el puerto: se cierra solo si no tiene trabajo.
      sendPrep(`Cerrando el conector ${h?.bridgeVersion || 'anterior'}…`);
      const st = await bridge('/status', undefined, 5000);
      if (st.ok && !['idle', 'prepared'].includes(st.data.state)) return {ok: false, error: `El conector ${h?.bridgeVersion || 'anterior'} tiene una operación activa. Termínala o cancélala y vuelve a pulsar Conectar.`};
      await bridge('/shutdown', {}, 5000);
      for (let i = 0; i < 40 && (await bridge('/health', undefined, 800)).status !== 0; i++) await sleep(250);
      if ((await bridge('/health', undefined, 800)).ok) return {ok: false, error: `El conector ${h?.bridgeVersion || 'anterior'} no se cerró. Reinicia Windows y vuelve a pulsar Conectar.`};
    }
    const rt = await ensureRuntime();
    sendPrep('Abriendo el conector…');
    embedded = spawn(rt.pyw, [rt.script], {cwd: rt.cwd, detached: true, stdio: 'ignore', windowsHide: true});
    embedded.on('error', () => {}); embedded.unref();
    for (let i = 0; i < 80; i++) {
      await sleep(250);
      h = await healthy(1000);
      if (h) return h.bridgeVersion === want ? {ok: true, health: h} : {ok: false, error: `Responde el conector ${h.bridgeVersion} en lugar del ${want}. Reinicia Windows y vuelve a pulsar Conectar.`};
    }
    return {ok: false, error: 'El conector no respondió. Revisa connector.log en ' + k40Folder()};
  } catch (e) {
    logLine?.('conector', e.message);
    return {ok: false, error: e.message, code: e.code};
  } finally { sendPrep(''); }
}
/** Al cerrar o reiniciar la app se libera el USB si la máquina está quieta (no si hay un trabajo en curso). */
async function releaseUsb() {
  try { const st = await bridge('/status', undefined, 1500); if (st.ok && st.data.connected && ['idle', 'prepared'].includes(st.data.state)) await bridge('/disconnect', {}, 2500); } catch {}
}
async function stopEmbedded() {
  await releaseUsb();
  if (!embedded) return;
  try { const st = await bridge('/status', undefined, 1500); if (st.ok && ['idle', 'prepared'].includes(st.data.state)) await bridge('/shutdown', {}, 1500); } catch {}
  embedded = null;
}

/* ------------------------------------------------------------ apartados de la web (Box, Gorras, Termos…) */
// Se cargan en vivo desde lzstudiotools.com: cada mejora de la web llega sola, sin reinstalar.
const SITE = /^lzweb:\/\/site(\/|$)/;
const SITE_PARTITION = 'persist:lzsite';
const siteDownloads = new Set();

/* ------------------------------------------------------------ herramientas de la web sin internet */
/*
 * Toda la carpeta web/ del repositorio (la misma que publica lzstudiotools.com) se copia a esta computadora
 * y se sirve como lzweb://site/. Funciona sin internet. Cuando la rama main cambia (se sube algo a la web),
 * la app baja solo los archivos que cambiaron, comprueba cada uno con su SHA de git y los cambia de golpe.
 */
const GH = 'juandppuente2003-netizen/lz-studio-toolsPublic';
const webDir = () => path.join(app.getPath('userData'), 'web');
const webIndexFile = () => path.join(app.getPath('userData'), 'web-index.json');
let web = {state: 'idle'};
const sendWeb = () => win?.webContents.send('web:status', web);
// Copia de las herramientas que viene dentro del instalador: la app funciona desde el primer momento sin
// descargar nada. Lo que cambie en la web después se baja a la carpeta del usuario y tiene prioridad.
const seedDir = () => (app.isPackaged ? path.join(process.resourcesPath, 'web') : path.join(__dirname, 'web-seed'));
let seedIndexCache;
const seedIndex = () => { if (seedIndexCache === undefined) { try { seedIndexCache = JSON.parse(fs.readFileSync(path.join(seedDir(), '.lz-index.json'), 'utf8')); } catch { seedIndexCache = null; } } return seedIndexCache; };
const readWebIndex = () => { try { return JSON.parse(fs.readFileSync(webIndexFile(), 'utf8')); } catch { const sd = seedIndex(); return sd ? {commit: sd.commit, files: {...sd.files}, seeded: true} : {commit: null, files: {}}; } };
let webIndexMem = null;
const webIndex = () => (webIndexMem ||= readWebIndex());
/** Archivo a servir: el bajado (si lo hay) o el del instalador cuando sigue siendo la versión vigente. */
function webFile(rel) {
  const own = path.normalize(path.join(webDir(), rel));
  if (!own.startsWith(webDir())) return null;
  if (fs.existsSync(own) && fs.statSync(own).isFile()) return own;
  const sd = seedIndex(), sha = webIndex().files[rel];
  if (sd && sha && sd.files[rel] === sha) { const f = path.normalize(path.join(seedDir(), rel)); if (f.startsWith(seedDir()) && fs.existsSync(f)) return f; }
  return null;
}
const gitSha = (buf) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
async function gh(url, accept = 'application/vnd.github+json') {
  const r = await net.fetch(url, {headers: {'User-Agent': 'LZ-Nest', Accept: accept}, cache: 'no-store'});
  if (!r.ok) throw new Error(r.status === 403 ? 'GitHub limitó las consultas; se reintenta más tarde.' : 'GitHub respondió ' + r.status);
  return r;
}
let webBusy = false;
async function syncWeb() {
  if (webBusy) return web;
  webBusy = true;
  const index = readWebIndex();
  try {
    web = {state: 'checking', commit: index.commit, files: Object.keys(index.files).length}; sendWeb();
    const head = (await (await gh(`https://api.github.com/repos/${GH}/commits/main`, 'application/vnd.github.sha')).text()).trim();
    if (!/^[0-9a-f]{40}$/.test(head)) throw new Error('Respuesta inválida de GitHub.');
    if (head === index.commit) { if (index.seeded && !fs.existsSync(webIndexFile())) { fs.mkdirSync(path.dirname(webIndexFile()), {recursive: true}); fs.writeFileSync(webIndexFile(), JSON.stringify({commit: index.commit, files: index.files, updated: Date.now()})); } web = {state: 'current', commit: head, files: Object.keys(index.files).length, checked: Date.now()}; sendWeb(); return web; }
    const tree = await (await gh(`https://api.github.com/repos/${GH}/git/trees/${head}?recursive=1`)).json();
    if (tree.truncated) throw new Error('El repositorio es demasiado grande para leerlo de una vez.');
    const wanted = {};
    for (const t of tree.tree) if (t.type === 'blob' && t.path.startsWith('web/')) wanted[t.path.slice(4)] = {sha: t.sha, size: t.size || 0};
    const sd = seedIndex();
    const inSeed = (p, sha) => !!(sd && sd.files[p] === sha && fs.existsSync(path.join(seedDir(), p)));
    const has = (p, sha) => (fs.existsSync(path.join(webDir(), p)) && index.files[p] === sha) || (!fs.existsSync(path.join(webDir(), p)) && inSeed(p, sha));
    // Si la versión nueva es justo la que trae el instalador, no se baja: se quita la copia propia y listo.
    const fromSeed = Object.entries(wanted).filter(([p, f]) => !has(p, f.sha) && inSeed(p, f.sha));
    const changed = Object.entries(wanted).filter(([p, f]) => !has(p, f.sha) && !inSeed(p, f.sha));
    const removed = Object.keys(index.files).filter((p) => !(p in wanted));
    const total = changed.reduce((s, [, f]) => s + f.size, 0);
    web = {state: 'downloading', commit: index.commit, target: head, done: 0, count: changed.length, bytes: 0, total, first: !index.commit}; sendWeb();
    const stage = path.join(app.getPath('userData'), 'web-nuevo');
    fs.rmSync(stage, {recursive: true, force: true});
    let next = 0;
    const worker = async () => {
      while (next < changed.length) {
        const [p, f] = changed[next++];
        const url = `https://raw.githubusercontent.com/${GH}/${head}/web/` + p.split('/').map(encodeURIComponent).join('/');
        let buf;
        for (let attempt = 0; attempt < 3; attempt++) {
          try { const r = await net.fetch(url, {cache: 'no-store'}); if (!r.ok) throw new Error('HTTP ' + r.status); buf = Buffer.from(await r.arrayBuffer()); if (gitSha(buf) !== f.sha) throw new Error('firma'); break; }
          catch (e) { buf = null; if (attempt === 2) throw new Error(`No se pudo bajar ${p} (${e.message}).`); }
        }
        const dst = path.join(stage, p); fs.mkdirSync(path.dirname(dst), {recursive: true}); fs.writeFileSync(dst, buf);
        web.done++; web.bytes += buf.length; sendWeb();
      }
    };
    await Promise.all(Array.from({length: 4}, worker));
    // Todo llegó y se comprobó: ahora se cambia de golpe.
    for (const [p] of changed) { const dst = path.join(webDir(), p); fs.mkdirSync(path.dirname(dst), {recursive: true}); fs.renameSync(path.join(stage, p), dst); }
    for (const p of removed) fs.rmSync(path.join(webDir(), p), {force: true});
    for (const [p] of fromSeed) fs.rmSync(path.join(webDir(), p), {force: true});
    fs.rmSync(stage, {recursive: true, force: true});
    const files = {}; for (const [p, f] of Object.entries(wanted)) files[p] = f.sha;
    const tmp = webIndexFile() + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({commit: head, files, updated: Date.now()})); fs.renameSync(tmp, webIndexFile());
    webIndexMem = null;
    web = {state: 'updated', commit: head, files: Object.keys(files).length, changed: changed.length, removed: removed.length, checked: Date.now(), first: !index.commit}; sendWeb();
  } catch (e) {
    web = {state: index.commit ? 'offline' : 'missing', commit: index.commit, files: Object.keys(index.files).length, error: e.message}; sendWeb();
    logLine('web', `Sincronización de herramientas: ${e.message}`);
  } finally { webBusy = false; }
  return web;
}
const MIME = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp4': 'video/mp4', '.webm': 'video/webm', '.txt': 'text/plain; charset=utf-8', '.pdf': 'application/pdf'};
function serveWeb(request) {
  const u = new URL(request.url);
  if (u.pathname.startsWith('/api/')) return new Response(JSON.stringify({message: 'En la app de escritorio no hay cuenta ni biblioteca en línea: todo se guarda en esta computadora.'}), {status: 503, headers: {'content-type': 'application/json'}});
  let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
  if (!rel || rel.endsWith('/')) rel += 'index.html';
  if (rel === 'box') rel = 'box/index.html';
  // En la app no hay inicio de sesión: el menú de cuenta de la web (que manda a «Mi cuenta» sin sesión) se sustituye.
  if (rel === 'account/account-nav.js') return new Response('export {};\n', {status: 200, headers: {'content-type': 'text/javascript; charset=utf-8'}});
  if (rel.includes('..')) return new Response('no', {status: 403});
  const file = webFile(rel);
  if (!file) return new Response(web.state === 'downloading' ? 'Descargando las herramientas…' : 'No encontrado', {status: 404, headers: {'content-type': 'text/plain; charset=utf-8'}});
  return net.fetch(pathToFileURL(file).toString()).then((r) => new Response(r.body, {status: 200, headers: {'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-cache'}}));
}

function setupSite() {
  const ses = session.fromPartition(SITE_PARTITION);
  ses.protocol.handle('lzweb', serveWeb);
  // Permisos (portapapeles, red local para el conector K40…) solo para la web oficial.
  ses.setPermissionRequestHandler((_wc, permission, cb, details) => cb(SITE.test(details.requestingUrl || '') && !['geolocation', 'media', 'openExternal'].includes(permission)));
  ses.setPermissionCheckHandler((_wc, permission, origin) => SITE.test(origin || '') && !['geolocation', 'media'].includes(permission));
  ses.on('will-download', (_e, item, contents) => {
    const from = (() => { try { return new URL(contents?.getURL() || '').pathname; } catch { return ''; } })();
    const dir = app.getPath('downloads'), name = item.getFilename().replace(/[<>:"/\\|?*]/g, '_') || 'archivo';
    const ext = path.extname(name), base = path.basename(name, ext);
    let target = path.join(dir, name);
    for (let i = 1; fs.existsSync(target); i++) target = path.join(dir, `${base} (${i})${ext}`);
    item.setSavePath(target);
    item.once('done', (_ev, state) => {
      if (state === 'completed') siteDownloads.add(target);
      win?.webContents.send('site:download', {path: target, name: path.basename(target), state, fromBox: from.startsWith('/box/')});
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
// Canal de actualizaciones: rama `nest-updates` del repositorio con latest.json y el instalador en partes
// (GitHub no acepta archivos de más de 100 MB). Se comprueba el SHA-256 completo antes de instalar.
const CHANNEL = 'https://raw.githubusercontent.com/juandppuente2003-netizen/lz-studio-toolsPublic/nest-updates/';
let update = {state: 'idle'};
const sendUpdate = () => win?.webContents.send('update:status', update);
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
const CHANNEL_URL = process.env.LZ_UPDATE_CHANNEL || CHANNEL;
const codeDir = () => path.join(app.getPath('userData'), 'code');
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const SAFE_REL = /^(main\.js|preload\.js|boot\.js|package\.json|build\/icon\.png|renderer\/[A-Za-z0-9._\/-]+)$/;
/**
 * Busca actualizaciones. Primero la de código (unos pocos MB, sin instalador: se aplica al reiniciar la app);
 * solo si cambia Electron hace falta el instalador completo. Todo se verifica con SHA-256 antes de usarse.
 */
async function checkUpdates() {
  if ((!app.isPackaged && !process.env.LZ_UPDATE_CHANNEL) || ['checking', 'downloading'].includes(update.state)) return update;
  // Si ya hay una versión de código lista (sin reiniciar) se vuelve a consultar: puede haber salido otra más nueva.
  const readyCode = update.state === 'ready' && update.kind === 'code' ? update : null;
  if (update.state === 'ready' && !readyCode) return update;
  update = {state: 'checking'}; sendUpdate();
  try {
    const rc = await net.fetch(CHANNEL_URL + 'code.json?t=' + Date.now(), {cache: 'no-store'}).catch(() => null);
    const code = rc?.ok ? await rc.json().catch(() => null) : null;
    // Una versión de código que ya falló al abrir en esta PC no se vuelve a instalar (se espera la siguiente).
    const failed = (() => { try { const c = JSON.parse(fs.readFileSync(path.join(codeDir(), 'current.json'), 'utf8')); return c.bad ? c.version : null; } catch { return null; } })();
    if (readyCode && !(code?.version && newer(code.version, readyCode.version))) { update = readyCode; sendUpdate(); return update; }
    if (code && /^\d+\.\d+\.\d+$/.test(code.version || '') && code.files && newer(code.version, VERSION) && code.electron === process.versions.electron && code.version !== failed) return await codeUpdate(code);
    if (readyCode) { update = readyCode; sendUpdate(); return update; }
    const r0 = await net.fetch(CHANNEL_URL + 'latest.json?t=' + Date.now(), {cache: 'no-store'});
    if (!r0.ok) throw new Error('No se pudo consultar las actualizaciones (' + r0.status + ').');
    const info = await r0.json();
    if (!/^\d+\.\d+\.\d+$/.test(info.version || '') || !Array.isArray(info.parts) || !/^[0-9a-f]{64}$/.test(info.sha256 || '')) throw new Error('Información de actualización inválida.');
    if (!newer(info.version, VERSION)) { update = {state: 'current', version: VERSION}; sendUpdate(); return update; }
    const target = path.join(os.tmpdir(), `LZ-Nest-${info.version}-instalador.exe`);
    update = {state: 'downloading', version: info.version, percent: 0, notes: info.notes || ''}; sendUpdate();
    const hash = crypto.createHash('sha256'), out = fs.createWriteStream(target), total = info.size || 1;
    let got = 0, last = -1;
    for (const part of info.parts) {
      if (!/^[A-Za-z0-9._-]+$/.test(part.name)) throw new Error('Parte inválida.');
      const r = await net.fetch(CHANNEL_URL + encodeURIComponent(part.name), {cache: 'no-store'});
      if (!r.ok) throw new Error('No se pudo descargar (' + r.status + ').');
      const reader = r.body.getReader();
      for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        hash.update(value); got += value.length;
        if (!out.write(Buffer.from(value))) await new Promise((res) => out.once('drain', res));
        const pct = Math.min(100, Math.floor(got * 100 / total));
        if (pct !== last) { last = pct; update.percent = pct; sendUpdate(); }
      }
    }
    await new Promise((res, rej) => out.end((e) => (e ? rej(e) : res())));
    if (hash.digest('hex') !== info.sha256) { fs.rmSync(target, {force: true}); throw new Error('La descarga no coincide con la firma publicada; se descartó.'); }
    update = {state: 'ready', kind: 'installer', version: info.version, file: target, notes: info.notes || ''}; sendUpdate();
  } catch (e) { update = readyCode || {state: 'error', error: e.message}; sendUpdate(); logLine('update', e.message); }
  return update;
}
/** Actualización de código: reutiliza los archivos que no cambiaron y baja solo los nuevos. */
async function codeUpdate(code) {
  const entries = Object.entries(code.files);
  if (!entries.length || entries.some(([rel, f]) => !SAFE_REL.test(rel) || rel.includes('..') || !/^[0-9a-f]{64}$/.test(f.sha256 || ''))) throw new Error('Lista de archivos de la actualización inválida.');
  if (!code.files['main.js'] || !code.files['renderer/index.html']) throw new Error('Actualización incompleta.');
  const dir = codeDir(), final = path.join(dir, code.version), stage = final + '.descargando';
  fs.rmSync(stage, {recursive: true, force: true}); fs.mkdirSync(stage, {recursive: true});
  const total = entries.reduce((s, [, f]) => s + (f.size || 0), 0) || 1;
  let done = 0, downloaded = 0, last = -1;
  update = {state: 'downloading', kind: 'code', version: code.version, percent: 0, notes: code.notes || ''}; sendUpdate();
  for (const [rel, f] of entries) {
    let buf = null;
    try { const local = fs.readFileSync(path.join(ROOT, rel)); if (sha256(local) === f.sha256) buf = local; } catch {}
    if (!buf) {
      const url = CHANNEL_URL + `code/${code.version}/` + rel.split('/').map(encodeURIComponent).join('/');
      const r = await net.fetch(url, {cache: 'no-store'});
      if (!r.ok) throw new Error(`No se pudo bajar ${rel} (${r.status}).`);
      buf = Buffer.from(await r.arrayBuffer());
      if (sha256(buf) !== f.sha256) throw new Error(`${rel} no coincide con la firma publicada; se descartó la actualización.`);
      downloaded += buf.length;
    }
    const out = path.join(stage, rel); fs.mkdirSync(path.dirname(out), {recursive: true}); fs.writeFileSync(out, buf);
    done += f.size || buf.length;
    const pct = Math.min(100, Math.floor(done * 100 / total)); if (pct !== last) { last = pct; update.percent = pct; sendUpdate(); }
  }
  fs.rmSync(final, {recursive: true, force: true}); fs.renameSync(stage, final);
  const tmp = path.join(dir, 'current.json.tmp');
  fs.writeFileSync(tmp, JSON.stringify({version: code.version, electron: process.versions.electron, installed: Date.now(), tries: 0})); fs.renameSync(tmp, path.join(dir, 'current.json'));
  // Limpieza: se conservan la versión nueva y la que está corriendo.
  for (const d of fs.readdirSync(dir)) if (/^\d+\.\d+\.\d+/.test(d) && d !== code.version && d !== VERSION) fs.rmSync(path.join(dir, d), {recursive: true, force: true});
  logLine('update', `Código ${code.version} listo (${Math.round(downloaded / 1024)} KB bajados).`);
  update = {state: 'ready', kind: 'code', version: code.version, notes: code.notes || ''}; sendUpdate();
  return update;
}
function installUpdate() {
  if (update.state !== 'ready') return false;
  // Nunca se reinicia la app con la fibra marcando o con la luz roja encendida.
  if (fiber?.busy()) { logLine('update', 'Actualización pospuesta: la fibra está trabajando.'); return false; }
  if (update.kind === 'code') {
    // Sin instalador: la app se reinicia y arranca con el código nuevo.
    if (win) win.__closing = true;
    Promise.all([releaseUsb(), fiber?.release()]).finally(() => { app.relaunch(); app.exit(0); });
    return true;
  }
  if (!fs.existsSync(update.file)) return false;
  // Instalación silenciosa: el instalador cierra la app, reemplaza archivos y la vuelve a abrir.
  spawn(update.file, ['/S'], {detached: true, stdio: 'ignore'}).unref();
  if (win) win.__closing = true;
  app.quit();
  return true;
}
/** El código descargado abrió bien: se borra el contador de intentos (ver boot.js). */
function markCodeHealthy() {
  if (!CODE.file) return;
  try { const cur = JSON.parse(fs.readFileSync(CODE.file, 'utf8')); if (cur.version === VERSION && cur.tries) { cur.tries = 0; fs.writeFileSync(CODE.file, JSON.stringify(cur)); } } catch {}
}

let win = null, fiber = null;
/** Ventana que pidió el diálogo (K40 o Fibra), para que el diálogo aparezca sobre ella. */
const ownerOf = (e) => (e?.sender && BrowserWindow.fromWebContents(e.sender)) || win;
function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1100, minHeight: 680, backgroundColor: '#0f1216', show: false, title: 'LZ Nest',
    icon: path.join(ROOT, 'build', 'icon.png'),
    webPreferences: {preload: path.join(ROOT, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, webviewTag: true},
  });
  win.once('ready-to-show', () => {
    win.maximize(); win.show(); setTimeout(markCodeHealthy, 15000);
    // Solo pruebas automáticas (sin gestor de ventanas no siempre se maximiza): LZ_TEST_WINDOW=ancho x alto lógicos.
    const t = /^(\d+)x(\d+)$/.exec(process.env.LZ_TEST_WINDOW || ''); if (t) win.setBounds({x: 0, y: 0, width: Number(t[1]), height: Number(t[2])});
  });
  // Enlaces externos en el navegador; la app nunca navega fuera de sí misma.
  win.webContents.setWindowOpenHandler(({url}) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return {action: 'deny'}; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://local/')) e.preventDefault(); });
  // Solo se permiten vistas de la web oficial, sin acceso a Node y en su propia sesión.
  win.webContents.on('will-attach-webview', (e, prefs, params) => {
    delete prefs.preload; prefs.nodeIntegration = false; prefs.contextIsolation = true; prefs.sandbox = true;
    // Grabar videos de gorras/termos aunque la ventana no tenga el foco.
    prefs.backgroundThrottling = false;
    if (!SITE.test(params.src || '') || params.partition !== SITE_PARTITION) e.preventDefault();
  });
  // Si la interfaz deja de responder, la ventana se puede cerrar igual.
  win.webContents.on('render-process-gone', (_e, d) => { win.__closing = true; logLine('crash', `La interfaz se cerró: ${d?.reason} (${d?.exitCode})`); });
  // Paro de emergencia: Esc dos veces seguidas en cualquier parte de la app cancela el trabajo.
  let lastEsc = 0;
  const watchEsc = (contents) => contents.on('before-input-event', (_e, input) => {
    if (input.type !== 'keyDown' || input.key !== 'Escape') return;
    const now = Date.now(); if (now - lastEsc < 700) { win?.webContents.send('app:emergency'); lastEsc = 0; } else lastEsc = now;
  });
  watchEsc(win.webContents);
  app.on('web-contents-created', (_e, c) => { if (c.getType() === 'webview') watchEsc(c); });
  win.on('close', (e) => {
    if (win.__closing) return;
    e.preventDefault();
    win.webContents.send('app:before-close');
  });
  win.loadURL('app://local/index.html');
}

/* ------------------------------------------------------------ control desde el celular (solo la red de la casa)
   La PC abre una página en la red local; el celular entra con el QR (lleva un código). Solo se aceptan
   direcciones de red local y peticiones con el código. Iniciar un corte desde el celular requiere que en la
   PC esté activado «Permitir iniciar»; pausar, reanudar y cancelar siempre se permiten. */
const remote = {server: null, port: 0, key: '', allowRun: false, state: null, seq: 0, waits: new Map(), sse: new Set(), last: 0, lastIp: ''};
const isLocalNet = (a = '') => { a = a.replace(/^::ffff:/, ''); return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|169\.254\.)/.test(a) || a === '::1' || /^(fc|fd|fe80)/i.test(a); };
function lanUrls() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const n of list || []) if (n.family === 'IPv4' && !n.internal && isLocalNet(n.address) && !n.address.startsWith('169.254.')) out.push(`http://${n.address}:${remote.port}/`);
  return out.sort((a, b) => (/\/\/192\.168\./.test(b) ? 1 : 0) - (/\/\/192\.168\./.test(a) ? 1 : 0));
}
const keyOk = (k) => { if (!remote.key || typeof k !== 'string' || k.length !== remote.key.length) return false; return crypto.timingSafeEqual(Buffer.from(k), Buffer.from(remote.key)); };
function remoteCmd(cmd, ms = 15000) {
  return new Promise((resolve) => {
    if (!win || win.isDestroyed()) { resolve({ok: false, error: 'La app no está lista.'}); return; }
    const id = ++remote.seq, t = setTimeout(() => { remote.waits.delete(id); resolve({ok: false, timeout: true, error: cmd.action === 'run' ? 'La PC no contestó a tiempo. No vuelvas a pulsar Iniciar: revisa abajo el estado del trabajo.' : 'La PC no respondió.'}); }, ms);
    remote.waits.set(id, (r) => { clearTimeout(t); resolve(r); });
    win.webContents.send('remote:cmd', id, cmd);
  });
}
const REMOTE_MIME = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml'};
function readBody(req, max) {
  return new Promise((resolve, reject) => { const parts = []; let n = 0; req.on('data', (c) => { n += c.length; if (n > max) { reject(new Error('Archivo demasiado grande.')); req.destroy(); } else parts.push(c); }); req.on('end', () => resolve(Buffer.concat(parts))); req.on('error', reject); });
}
async function remoteHandler(req, res) {
  const send = (code, body, type = 'application/json; charset=utf-8', extra = {}) => { res.writeHead(code, {'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra}); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
  if (!isLocalNet(req.socket.remoteAddress)) return send(403, {error: 'Solo red local.'});
  const url = new URL(req.url, 'http://x'), p = url.pathname;
  if (!p.startsWith('/api/')) {
    // Página del celular (sin código: no contiene datos ni da control).
    const map = {'/': 'remote/index.html', '/index.html': 'remote/index.html', '/inter.woff2': 'vendor/inter.woff2', '/icon.png': 'icon.png'};
    const rel = map[p] || (/^\/remote\/[\w.-]+$/.test(p) ? p.slice(1) : /^\/vendor\/(icons\.js)$/.test(p) ? p.slice(1) : null);
    if (!rel) return send(404, 'No encontrado', 'text/plain');
    try { return send(200, fs.readFileSync(path.join(RENDERER, rel)), REMOTE_MIME[path.extname(rel)] || 'application/octet-stream', {'cache-control': 'no-cache', 'content-security-policy': "default-src 'self'; img-src 'self' blob: data:; script-src 'self'; style-src 'self'; connect-src 'self'; font-src 'self'", 'referrer-policy': 'no-referrer'}); } catch { return send(404, 'No encontrado', 'text/plain'); }
  }
  if (!keyOk(req.headers['x-lz-key'] || url.searchParams.get('k'))) return send(401, {error: 'Código incorrecto. Vuelve a escanear el QR de la PC.'});
  remote.last = Date.now(); remote.lastIp = req.socket.remoteAddress.replace(/^::ffff:/, '');
  try {
    if (p === '/api/state' && req.method === 'GET') return send(200, {...(remote.state || {}), allowRun: remote.allowRun});
    if (p === '/api/events' && req.method === 'GET') {
      res.writeHead(200, {'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive'});
      res.write(`data: ${JSON.stringify({...(remote.state || {}), allowRun: remote.allowRun})}\n\n`);
      remote.sse.add(res); const ping = setInterval(() => res.write(': ping\n\n'), 15000);
      req.on('close', () => { clearInterval(ping); remote.sse.delete(res); });
      return;
    }
    if ((p === '/api/view.jpg' || p === '/api/camera.jpg') && req.method === 'GET') {
      const r = await remoteCmd({action: 'snapshot', which: p.includes('camera') ? 'camera' : 'view'}, 8000);
      if (!r.ok || !r.data) return send(404, {error: r.error || 'Sin imagen.'});
      return send(200, Buffer.from(r.data.split(',')[1], 'base64'), 'image/jpeg');
    }
    if (p === '/api/cmd' && req.method === 'POST') {
      const cmd = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8') || '{}');
      if (typeof cmd.action !== 'string') return send(400, {error: 'Orden inválida.'});
      if ((cmd.action === 'run' || (cmd.action === 'modal' && cmd.kind === 'primary')) && !remote.allowRun) return send(403, {error: 'Iniciar desde el celular está apagado. Actívalo en la PC: Láser › Control desde el celular.'});
      logLine('remote', `${remote.lastIp}: ${cmd.action}${cmd.id ? ' ' + cmd.id : ''}`);
      // Iniciar espera el resultado real (validar, posicionar y ejecutar); revisar arma el trabajo sin moverlo.
      const wait = cmd.action === 'run' ? 150000 : cmd.action === 'review' ? 90000 : 15000;
      return send(200, await remoteCmd({...cmd, allowRun: remote.allowRun}, wait));
    }
    if (p === '/api/upload' && req.method === 'POST') {
      const name = String(url.searchParams.get('name') || 'diseño').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
      const ext = path.extname(name).toLowerCase(), body = await readBody(req, 25 * 1024 * 1024);
      if (!['.svg', '.png', '.jpg', '.jpeg'].includes(ext)) return send(400, {error: 'Solo SVG, PNG o JPG.'});
      logLine('remote', `${remote.lastIp}: envió ${name} (${Math.round(body.length / 1024)} KB)`);
      const file = ext === '.svg' ? {name, kind: 'svg', text: body.toString('utf8')} : {name, kind: 'image', dataUrl: `data:image/${ext === '.png' ? 'png' : 'jpeg'};base64,${body.toString('base64')}`};
      return send(200, await remoteCmd({action: 'upload', file}, 60000));
    }
    return send(404, {error: 'No encontrado'});
  } catch (e) { return send(500, {error: e.message}); }
}
function stopRemote() { if (remote.server) { for (const r of remote.sse) try { r.end(); } catch {} remote.sse.clear(); remote.server.close(); remote.server = null; remote.port = 0; } }
function startRemote() {
  return new Promise((resolve) => {
    if (remote.server) { resolve(true); return; }
    let port = 17850;
    const tryListen = () => {
      const srv = http.createServer((q, r) => { remoteHandler(q, r).catch(() => { try { r.end(); } catch {} }); });
      srv.once('error', (e) => { if (e.code === 'EADDRINUSE' && port < 17860) { port++; tryListen(); } else { logLine('remote', e.message); resolve(false); } });
      srv.listen(port, '0.0.0.0', () => { remote.server = srv; remote.port = port; logLine('remote', `Control desde el celular en el puerto ${port}`); resolve(true); });
    };
    tryListen();
  });
}

/* ------------------------------------------------------------ registro de errores (para diagnosticar en otra PC) */
const logFile = () => path.join(app.getPath('userData'), 'logs', 'lz-nest.log');
function logLine(level, msg) {
  try {
    const f = logFile(); fs.mkdirSync(path.dirname(f), {recursive: true});
    try { if (fs.statSync(f).size > 1024 * 1024) fs.renameSync(f, f.replace(/\.log$/, '.anterior.log')); } catch {}
    fs.appendFileSync(f, `${new Date().toISOString()} [${level}] ${String(msg).replace(/\s+$/, '').slice(0, 4000)}\n`);
  } catch {}
}
process.on('uncaughtException', (e) => logLine('main', e?.stack || e));
process.on('unhandledRejection', (e) => logLine('main', e?.stack || e));
if (process.platform === 'win32') app.setAppUserModelId('com.lzstudiotools.nest');
app.whenReady().then(() => {
  logLine('info', `LZ Nest ${VERSION}${VERSION !== CODE.bundled ? ` (instalador ${CODE.bundled})` : ''} · ${process.platform} ${process.arch} · Electron ${process.versions.electron}`);
  Menu.setApplicationMenu(null);
  const appHandler = (request) => {
    const url = new URL(request.url);
    const file = path.normalize(path.join(RENDERER, decodeURIComponent(url.pathname)));
    if (!file.startsWith(RENDERER)) return new Response('no', {status: 403});
    return net.fetch(pathToFileURL(file).toString()).then((r) => {
      const headers = new Headers(r.headers);
      headers.set('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob: data:");
      if (/\.m?js$/.test(file)) headers.set('Content-Type', 'text/javascript');
      return new Response(r.body, {status: r.status, headers});
    });
  };
  protocol.handle('app', appHandler);
  // Fibra (EZCAD2): ventana, conector y almacenamiento propios. La K40 no cambia.
  fiber = require(path.join(RENDERER, 'fiber', 'main-fiber.cjs')).setup({app, BrowserWindow, ipcMain, dialog, session, shell, ROOT, appHandler, logLine, findPython, runCmd, iconPath: path.join(ROOT, 'build', 'icon.png'), mainWindow: () => win});

  ipcMain.handle('k40:request', async (_e, route, body) => {
    if (fiber?.fromFiber(_e)) return fiber.request(route, body, route === '/prepare' ? 180000 : 12000);
    if (!ALLOWED.has(route)) return {ok: false, status: 0, data: {error: 'Ruta no permitida.'}};
    const r = await bridge(route, body, route === '/prepare' ? 180000 : 12000);
    if (!r.ok && route !== '/health' && route !== '/status') logLine('k40', `${route} → ${r.status} ${r.data?.error || r.data?.message || ''}`);
    return r;
  });
  ipcMain.handle('k40:info', (_e) => { if (fiber?.fromFiber(_e)) return fiber.info(); const c = connectorInstall(); return {installed: c.installed, folder: c.folder, token: !!readToken(), platform: process.platform, download: CONNECTOR_ZIP, embedded: embeddedVersion()}; });
  // Solo inicia el proceso del conector ya instalado (igual que el inicio con Windows). No mueve nada.
  ipcMain.handle('k40:start', async (_e) => {
    if (fiber?.fromFiber(_e)) return fiber.ensure();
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
  ipcMain.handle('k40:download', (_e) => (fiber?.fromFiber(_e) ? null : shell.openExternal(CONNECTOR_ZIP)));
  ipcMain.handle('k40:ensure', (_e) => (fiber?.fromFiber(_e) ? fiber.ensure() : startEmbedded()));
  ipcMain.handle('k40:python', () => shell.openExternal('https://www.python.org/downloads/windows/'));

  // Importar abre siempre en la carpeta de la que más importas (cuenta cada importación; empate → la más reciente).
  const foldersFile = () => path.join(app.getPath('userData'), 'carpetas-importar.json');
  const readFolders = () => { try { const o = JSON.parse(fs.readFileSync(foldersFile(), 'utf8')); return o && typeof o === 'object' ? o : {}; } catch { return {}; } };
  const countFolder = (paths) => {
    const dirs = [...new Set(paths.map((p) => path.dirname(p)))]; if (!dirs.length) return;
    const o = readFolders(), now = Date.now();
    for (const d of dirs) o[d] = {n: (o[d]?.n || 0) + 1, last: now};
    const keep = Object.entries(o).sort((a, b) => b[1].n - a[1].n || b[1].last - a[1].last).slice(0, 30);
    try { fs.writeFileSync(foldersFile(), JSON.stringify(Object.fromEntries(keep))); } catch {}
  };
  // Sin congelar la app: una carpeta en USB desconectada, red o nube puede tardar muchos segundos en contestar.
  // Se pregunta a las más usadas a la vez y, si no contestan en 0.4 s, Windows abre en la última carpeta que usaste.
  const favoriteFolder = async () => {
    const dirs = Object.entries(readFolders()).sort((a, b) => b[1].n - a[1].n || b[1].last - a[1].last).map(([d]) => d).slice(0, 6), state = dirs.map(() => null);
    const asks = dirs.map((d, i) => fs.promises.stat(d).then((s) => { state[i] = s.isDirectory(); }, () => { state[i] = false; }));
    await Promise.race([Promise.all(asks), new Promise((r) => setTimeout(r, 400))]);
    return dirs.find((_, i) => state[i]);
  };
  ipcMain.handle('file:openSvg', async (_e) => {
    const fav = await favoriteFolder();
    const r = await dialog.showOpenDialog(ownerOf(_e), {title: 'Importar diseños', ...(fav ? {defaultPath: fav} : {}), properties: ['openFile', 'multiSelections'], filters: [{name: 'Diseños', extensions: ['svg', 'png', 'jpg', 'jpeg']}]});
    if (r.canceled) return [];
    countFolder(r.filePaths);
    return r.filePaths.map(readDesignFile).filter(Boolean);
  });
  ipcMain.handle('file:readPaths', (_e, paths) => { const l = (Array.isArray(paths) ? paths : []).slice(0, 50); countFolder(l.filter((p) => typeof p === 'string')); return l.map(readDesignFile).filter(Boolean); });
  // Proyectos recientes (pantalla de inicio): ruta, nombre, fecha y miniatura pequeña.
  const recentFile = () => path.join(app.getPath('userData'), 'recientes.json');
  const readRecent = () => { try { const l = JSON.parse(fs.readFileSync(recentFile(), 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } };
  ipcMain.handle('recent:list', () => readRecent().map((r) => ({...r, exists: fs.existsSync(r.path)})));
  ipcMain.handle('recent:add', (_e, entry) => {
    if (!entry || typeof entry.path !== 'string' || !/\.lznest$/i.test(entry.path)) return false;
    const thumb = typeof entry.thumb === 'string' && entry.thumb.startsWith('data:image/') && entry.thumb.length < 200000 ? entry.thumb : null;
    const list = [{path: entry.path, name: path.basename(entry.path).replace(/\.lznest$/i, ''), date: Date.now(), pieces: Number(entry.pieces) || 0, thumb}, ...readRecent().filter((r) => r.path !== entry.path)].slice(0, 12);
    fs.writeFileSync(recentFile(), JSON.stringify(list)); return true;
  });
  ipcMain.handle('recent:open', (_e, p) => { if (!readRecent().some((r) => r.path === p)) return null; try { return {path: p, text: fs.readFileSync(p, 'utf8')}; } catch { return null; } });
  ipcMain.handle('recent:remove', (_e, p) => { fs.writeFileSync(recentFile(), JSON.stringify(readRecent().filter((r) => r.path !== p))); return true; });
  ipcMain.handle('file:openProject', async (_e) => {
    const r = await dialog.showOpenDialog(ownerOf(_e), {title: 'Abrir proyecto', properties: ['openFile'], filters: [{name: 'Proyecto LZ Nest', extensions: ['lznest']}]});
    if (r.canceled) return null;
    return {path: r.filePaths[0], text: fs.readFileSync(r.filePaths[0], 'utf8')};
  });
  ipcMain.handle('file:saveProject', async (_e, text, current, saveAs) => {
    let target = current && !saveAs ? current : null;
    if (!target) {
      const r = await dialog.showSaveDialog(ownerOf(_e), {title: 'Guardar proyecto', defaultPath: 'proyecto.lznest', filters: [{name: 'Proyecto LZ Nest', extensions: ['lznest']}]});
      if (r.canceled) return null;
      target = r.filePath;
    }
    const tmp = target + '.tmp';
    fs.writeFileSync(tmp, text, 'utf8'); fs.renameSync(tmp, target);
    return target;
  });
  ipcMain.handle('file:exportSvg', async (_e, text, name) => {
    const r = await dialog.showSaveDialog(ownerOf(_e), {title: 'Exportar SVG', defaultPath: name || 'hoja.svg', filters: [{name: 'SVG', extensions: ['svg']}]});
    if (r.canceled) return null;
    fs.writeFileSync(r.filePath, text, 'utf8');
    return r.filePath;
  });
  /* ---------------------------------------------------------- Diseño (editor de vectores) */
  const toBuf = (d) => (typeof d === 'string' ? Buffer.from(d, 'utf8') : Buffer.from(d));
  const studioDir = () => { try { return JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'diseno-carpeta.json'), 'utf8')).dir; } catch { return app.getPath('documents'); } };
  const rememberDir = (p) => { try { fs.writeFileSync(path.join(app.getPath('userData'), 'diseno-carpeta.json'), JSON.stringify({dir: path.dirname(p)})); } catch {} };
  ipcMain.handle('studio:saveFile', async (_e, data, name, filters, current) => {
    let target = current && fs.existsSync(path.dirname(current)) ? current : null;
    if (!target) {
      const r = await dialog.showSaveDialog(win, {title: 'Guardar', defaultPath: path.join(studioDir(), name || 'diseno'), filters: filters || []});
      if (r.canceled) return null; target = r.filePath;
    }
    const tmp = target + '.tmp'; fs.writeFileSync(tmp, toBuf(data)); fs.renameSync(tmp, target); rememberDir(target);
    return target;
  });
  ipcMain.handle('studio:saveMany', async (_e, files) => {
    const r = await dialog.showOpenDialog(win, {title: 'Elige la carpeta donde guardar los archivos', defaultPath: studioDir(), properties: ['openDirectory', 'createDirectory']});
    if (r.canceled || !r.filePaths[0]) return null;
    const dir = r.filePaths[0];
    for (const f of files) { const safe = String(f.name).replace(/[\\/:*?"<>|]+/g, '-').slice(0, 120); fs.writeFileSync(path.join(dir, safe), toBuf(f.data)); }
    try { fs.writeFileSync(path.join(app.getPath('userData'), 'diseno-carpeta.json'), JSON.stringify({dir})); } catch {}
    return dir;
  });
  ipcMain.handle('studio:open', async (_e, filters, multi) => {
    const r = await dialog.showOpenDialog(win, {title: 'Abrir', defaultPath: studioDir(), filters, properties: multi ? ['openFile', 'multiSelections'] : ['openFile']});
    if (r.canceled) return [];
    return r.filePaths.slice(0, 40).map((p) => {
      const ext = path.extname(p).toLowerCase(), buf = fs.readFileSync(p);
      if (buf.length > 60e6) return {name: path.basename(p), path: p, error: 'Archivo demasiado grande'};
      rememberDir(p);
      return /\.(png|jpe?g|webp|bmp|gif)$/.test(ext) ? {name: path.basename(p), path: p, dataUrl: `data:image/${ext === '.jpg' ? 'jpeg' : ext.slice(1)};base64,${buf.toString('base64')}`} : {name: path.basename(p), path: p, text: buf.toString('utf8')};
    });
  });
  const studioAuto = path.join(app.getPath('userData'), 'diseno-actual.lzdiseno');
  ipcMain.handle('studio:autosave', (_e, text) => { if (typeof text !== 'string' || text.length > 80e6) return false; const tmp = studioAuto + '.tmp'; fs.writeFileSync(tmp, text, 'utf8'); fs.renameSync(tmp, studioAuto); return true; });
  // Último trabajo enviado (para continuar si se interrumpe). Solo se guarda y se lee: nunca se envía solo.
  const lastJobFile = path.join(app.getPath('userData'), 'ultimo-trabajo.json'), lastJobState = lastJobFile.replace(/\.json$/, '-estado.json');
  const writeAtomic = (f, text) => { const tmp = f + '.tmp'; fs.writeFileSync(tmp, text, 'utf8'); fs.renameSync(tmp, f); };
  ipcMain.handle('resume:save', (_e, text) => { if (typeof text !== 'string' || text.length > 200e6) return false; writeAtomic(lastJobFile, text); return true; });
  ipcMain.handle('resume:state', (_e, st) => { try { writeAtomic(lastJobState, JSON.stringify(st || {})); return true; } catch { return false; } });
  ipcMain.handle('resume:load', () => { try { return {job: fs.readFileSync(lastJobFile, 'utf8'), state: JSON.parse(fs.readFileSync(lastJobState, 'utf8'))}; } catch { return null; } });
  ipcMain.handle('resume:clear', () => { for (const f of [lastJobFile, lastJobState]) fs.rmSync(f, {force: true}); return true; });
  ipcMain.handle('studio:loadAutosave', () => { try { return fs.readFileSync(studioAuto, 'utf8'); } catch { return null; } });
  // PDF: se dibuja el SVG en una ventana oculta y Chromium lo imprime a PDF del tamaño exacto (vectorial).
  ipcMain.handle('studio:pdf', async (_e, svg, wmm, hmm) => {
    const w = new BrowserWindow({show: false, webPreferences: {offscreen: true, javascript: false}});
    try {
      const html = `<!doctype html><html><head><style>@page{size:${wmm}mm ${hmm}mm;margin:0}html,body{margin:0;padding:0}svg{display:block;width:${wmm}mm;height:${hmm}mm}</style></head><body>${svg}</body></html>`;
      await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
      const pdf = await w.webContents.printToPDF({pageSize: {width: wmm / 25.4, height: hmm / 25.4}, margins: {marginType: 'none'}, printBackground: true, preferCSSPageSize: true});
      return new Uint8Array(pdf);
    } finally { w.destroy(); }
  });

  // Copia de seguridad automática (local, en esta computadora).
  const autosave = path.join(app.getPath('userData'), 'sesion.lznest');
  const autosaveOf = (e) => (fiber?.fromFiber(e) ? fiber.sessionFile() : autosave);
  ipcMain.handle('session:save', (_e, text) => { const f = autosaveOf(_e), tmp = f + '.tmp'; fs.writeFileSync(tmp, text, 'utf8'); fs.renameSync(tmp, f); return true; });
  ipcMain.handle('session:load', (_e) => { try { return fs.readFileSync(autosaveOf(_e), 'utf8'); } catch { return null; } });
  // Ajustes (materiales, máquina, preferencias): copia en archivo además del almacenamiento interno,
  // para que nunca se pierdan aunque se borre la caché de la app.
  const prefsFile = path.join(app.getPath('userData'), 'ajustes.json');
  ipcMain.handle('prefs:save', (_e, text) => { if (typeof text !== 'string' || text.length > 20e6) return false; const pf = fiber?.fromFiber(_e) ? fiber.prefsFile() : prefsFile, tmp = pf + '.tmp'; fs.writeFileSync(tmp, text, 'utf8'); fs.renameSync(tmp, pf); return true; });
  ipcMain.handle('prefs:load', (_e) => { try { return fs.readFileSync(fiber?.fromFiber(_e) ? fiber.prefsFile() : prefsFile, 'utf8'); } catch { return null; } });
  ipcMain.handle('app:close', (_e) => { if (fiber?.fromFiber(_e)) { fiber.close(); return; } if (win) { win.__closing = true; win.close(); } fiber?.close(); });
  ipcMain.handle('app:version', () => VERSION);
  ipcMain.on('log:write', (_e, level, msg) => logLine(String(level).slice(0, 12), msg));
  ipcMain.handle('remote:config', async (_e, cfg = {}) => {
    if (fiber?.fromFiber(_e)) return {on: false, error: 'El celular se usa desde la ventana de la K40.'};
    remote.key = typeof cfg.key === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(cfg.key) ? cfg.key : remote.key;
    remote.allowRun = !!cfg.allowRun;
    if (cfg.on) { const ok = await startRemote(); if (!ok) return {on: false, error: 'No se pudo abrir el puerto en esta PC.'}; } else stopRemote();
    return {on: !!remote.server, port: remote.port, urls: remote.server ? lanUrls() : [], last: remote.last, lastIp: remote.lastIp};
  });
  ipcMain.on('remote:state', (_e, st) => {
    remote.state = st;
    const now = Date.now();
    if (remote.sse.size && now - (remote.lastPush || 0) > 450) { remote.lastPush = now; const msg = `data: ${JSON.stringify({...st, allowRun: remote.allowRun})}\n\n`; for (const r of remote.sse) try { r.write(msg); } catch {} }
  });
  ipcMain.on('remote:reply', (_e, id, r) => { const f = remote.waits.get(id); if (f) { remote.waits.delete(id); f(r && typeof r === 'object' ? r : {ok: !!r}); } });
  ipcMain.handle('log:show', () => { const f = logFile(); if (!fs.existsSync(f)) logLine('info', 'Registro creado.'); shell.showItemInFolder(f); return f; });
  ipcMain.handle('backup:save', async (_e, text, kind) => {
    const stamp = new Date().toISOString().slice(0, 10), mats = kind === 'materials';
    const r = await dialog.showSaveDialog(ownerOf(_e), {title: mats ? 'Exportar materiales' : 'Respaldar ajustes', defaultPath: `LZ-Nest-${mats ? 'materiales' : 'ajustes'}-${stamp}.json`, filters: [{name: mats ? 'Materiales de LZ Nest' : 'Respaldo de LZ Nest', extensions: ['json']}]});
    if (r.canceled) return null;
    fs.writeFileSync(r.filePath, text, 'utf8'); return r.filePath;
  });
  ipcMain.handle('backup:open', async (_e, kind) => {
    const r = await dialog.showOpenDialog(ownerOf(_e), {title: kind === 'materials' ? 'Importar materiales' : 'Restaurar ajustes', properties: ['openFile'], filters: [{name: 'LZ Nest', extensions: ['json']}]});
    if (r.canceled || !r.filePaths[0]) return null;
    const st = fs.statSync(r.filePaths[0]); if (st.size > 20 * 1024 * 1024) return null;
    return fs.readFileSync(r.filePaths[0], 'utf8');
  });
  // Pedidos: lista y proyecto de cada pedido, guardados en esta computadora.
  const ordersDir = () => { const d = path.join(app.getPath('userData'), 'pedidos'); fs.mkdirSync(d, {recursive: true}); return d; };
  const safeId = (id) => /^[a-z0-9]{4,40}$/i.test(String(id)) ? String(id) : null;
  ipcMain.handle('orders:load', () => { try { return JSON.parse(fs.readFileSync(path.join(ordersDir(), 'pedidos.json'), 'utf8')); } catch { return []; } });
  ipcMain.handle('orders:save', (_e, list) => { const f = path.join(ordersDir(), 'pedidos.json'); fs.writeFileSync(f + '.tmp', JSON.stringify(list)); fs.renameSync(f + '.tmp', f); return true; });
  ipcMain.handle('orders:saveProject', (_e, id, text) => { id = safeId(id); if (!id) return false; fs.writeFileSync(path.join(ordersDir(), id + '.lznest'), text); return true; });
  ipcMain.handle('orders:readProject', (_e, id) => { id = safeId(id); if (!id) return null; try { return fs.readFileSync(path.join(ordersDir(), id + '.lznest'), 'utf8'); } catch { return null; } });
  // Fuentes instaladas (para la herramienta de texto). Solo se leen archivos de estas carpetas.
  const fontDirs = () => process.platform === 'win32'
    ? [path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts'), path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Windows', 'Fonts')]
    : ['/usr/share/fonts', '/usr/local/share/fonts', path.join(app.getPath('home'), '.fonts'), path.join(app.getPath('home'), '.local', 'share', 'fonts')];
  let fontList = null;
  /** Nombre real de la fuente (familia y estilo) leyendo solo la tabla «name» del archivo. */
  const styleRank = (st) => { const x = String(st).toLowerCase(); return x === 'regular' || x === 'normal' ? 0 : x === 'italic' ? 1 : x === 'bold' ? 2 : x === 'bold italic' ? 3 : 4; };
  function fontNames(file) {
    let fd;
    try {
      fd = fs.openSync(file, 'r');
      const rd = (pos, len) => { const b = Buffer.alloc(len); const n = fs.readSync(fd, b, 0, len, pos); return b.subarray(0, n); };
      const head = rd(0, 12);
      if (head.length < 12) return null;
      const numTables = head.readUInt16BE(4);
      if (numTables > 200) return null;
      const dir = rd(12, numTables * 16);
      let off = -1, len = 0;
      for (let i = 0; i < numTables; i++) if (dir.toString('latin1', i * 16, i * 16 + 4) === 'name') { off = dir.readUInt32BE(i * 16 + 8); len = dir.readUInt32BE(i * 16 + 12); }
      if (off < 0 || len > 1 << 20) return null;
      const t = rd(off, len), count = t.readUInt16BE(2), strOff = t.readUInt16BE(4), found = {};
      for (let i = 0; i < count; i++) {
        const r = 6 + i * 12; if (r + 12 > t.length) break;
        const plat = t.readUInt16BE(r), lang = t.readUInt16BE(r + 4), id = t.readUInt16BE(r + 6), l = t.readUInt16BE(r + 8), o = t.readUInt16BE(r + 10);
        if (![1, 2, 4, 16, 17].includes(id)) continue;
        const raw = t.subarray(strOff + o, strOff + o + l); let str;
        if (plat === 3 || plat === 0) { const sw = Buffer.from(raw); sw.swap16?.(); str = sw.toString('utf16le'); } else if (plat === 1 && lang === 0) str = raw.toString('latin1'); else continue;
        // Preferencia: español, luego inglés (EE. UU.), luego cualquiera.
        const score = lang === 0x0C0A || lang === 0x080A ? 3 : lang === 0x0409 || (plat === 1 && lang === 0) ? 2 : 1;
        if (!found[id] || found[id].score < score) found[id] = {str: str.replace(/\0/g, '').trim(), score};
      }
      const family = (found[16] || found[1])?.str, style = (found[17] || found[2])?.str, full = found[4]?.str;
      return family ? {family, style: style || 'Regular', full} : null;
    } catch { return null; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
  }
  ipcMain.handle('fonts:list', () => {
    if (fontList) return fontList;
    const out = [], walk = (d, depth = 0) => { let items = []; try { items = fs.readdirSync(d, {withFileTypes: true}); } catch { return; } for (const it of items) { const p = path.join(d, it.name); if (it.isDirectory() && depth < 4) walk(p, depth + 1); else if (/\.(ttf|otf)$/i.test(it.name)) out.push(p); } };
    for (const d of fontDirs()) walk(d);
    fontList = out.map((file) => {
      const fallback = path.basename(file).replace(/\.(ttf|otf)$/i, '').replace(/[-_]+/g, ' ');
      const n = fontNames(file) || {};
      return {file, family: n.family || fallback, style: n.style || 'Regular', name: n.full || (n.family ? `${n.family} ${n.style || ''}`.trim() : fallback)};
    }).sort((a, b) => a.family.localeCompare(b.family, 'es') || styleRank(a.style) - styleRank(b.style) || a.style.localeCompare(b.style, 'es'));
    return fontList;
  });
  ipcMain.handle('fonts:read', (_e, file) => {
    if (!fontList?.some((f) => f.file === file)) return null;
    const b = fs.readFileSync(file); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  });
  ipcMain.handle('update:check', () => checkUpdates());
  ipcMain.handle('update:get', () => update);
  ipcMain.handle('update:install', () => installUpdate());
  // Archivos bajados desde Box u otros apartados: solo los que bajó esta sesión.
  ipcMain.handle('site:readDownload', (_e, p) => {
    if (!siteDownloads.has(p)) return null;
    if (/\.zip$/i.test(p)) return readZipSvgs(p);
    const f = readDesignFile(p); return f ? [f] : [];
  });
  ipcMain.handle('web:get', () => ({...web, installed: !!readWebIndex().commit}));
  ipcMain.handle('web:check', () => syncWeb());
  ipcMain.handle('site:showFile', (_e, p) => { if (siteDownloads.has(p)) shell.showItemInFolder(p); });
  setupSite();
  // Herramientas de la web: al abrir y cada 30 minutos (una consulta corta si no hay cambios).
  setTimeout(syncWeb, 2500);
  setInterval(syncWeb, 30 * 60 * 1000);
  // Revisa al abrir y cada 6 horas.
  setTimeout(checkUpdates, 8000);
  setInterval(checkUpdates, 6 * 3600 * 1000);

  createWindow();
});
app.on('window-all-closed', async () => { stopRemote(); await Promise.all([stopEmbedded(), fiber?.release()]); app.quit(); });

function readDesignFile(p) {
  try {
    const ext = path.extname(p).toLowerCase(), stat = fs.statSync(p);
    if (stat.size > 25 * 1024 * 1024) return {name: path.basename(p), error: 'El archivo supera 25 MB.'};
    if (ext === '.svg') return {name: path.basename(p), path: p, mtime: stat.mtimeMs, kind: 'svg', text: fs.readFileSync(p, 'utf8')};
    if (['.png', '.jpg', '.jpeg'].includes(ext)) return {name: path.basename(p), path: p, mtime: stat.mtimeMs, kind: 'image', dataUrl: `data:image/${ext === '.png' ? 'png' : 'jpeg'};base64,` + fs.readFileSync(p).toString('base64')};
    return {name: path.basename(p), error: 'Formato no compatible.'};
  } catch (e) { return {name: path.basename(p), error: 'No se pudo leer el archivo.'}; }
}

/** Lee los SVG de un ZIP sin comprimir (los de Box usan «store»). Los comprimidos se omiten. */
function readZipSvgs(p) {
  try {
    const buf = fs.readFileSync(p), out = [];
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) return [];
    let at = buf.readUInt32LE(eocd + 16);
    const count = buf.readUInt16LE(eocd + 10);
    for (let k = 0; k < count && buf.readUInt32LE(at) === 0x02014b50; k++) {
      const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20), nameLen = buf.readUInt16LE(at + 28), extra = buf.readUInt16LE(at + 30), comment = buf.readUInt16LE(at + 32), local = buf.readUInt32LE(at + 42);
      const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
      at += 46 + nameLen + extra + comment;
      if (method !== 0 || !/\.svg$/i.test(name) || size > 25 * 1024 * 1024) continue;
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      out.push({name: path.basename(name), kind: 'svg', text: buf.toString('utf8', start, start + size)});
    }
    return out;
  } catch { return []; }
}
