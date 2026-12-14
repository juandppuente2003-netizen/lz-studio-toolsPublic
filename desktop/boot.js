'use strict';
/**
 * Arranque de LZ Nest. Si hay un código más nuevo descargado (actualización sin instalador), lo usa;
 * si no, usa el que trae el instalador. Si el código nuevo falla al abrir 3 veces seguidas, se vuelve
 * al del instalador para que la app nunca quede sin abrir.
 */
const {app} = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const bundled = require('./package.json').version;
const newer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };

function pick() {
  try {
    const dir = path.join(app.getPath('userData'), 'code'), file = path.join(dir, 'current.json');
    const cur = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!cur || cur.bad || !/^\d+\.\d+\.\d+$/.test(cur.version || '')) return null;
    if (!newer(cur.version, bundled)) return null;                       // el instalador ya trae algo igual o más nuevo
    if (cur.electron && cur.electron !== process.versions.electron) return null;
    const root = path.join(dir, cur.version);
    if (path.dirname(root) !== dir || !fs.existsSync(path.join(root, 'main.js')) || !fs.existsSync(path.join(root, 'renderer', 'index.html'))) return null;
    if ((cur.tries || 0) >= 3) { cur.bad = true; fs.writeFileSync(file, JSON.stringify(cur)); return null; }
    cur.tries = (cur.tries || 0) + 1; fs.writeFileSync(file, JSON.stringify(cur));
    return {root, version: cur.version, bundled, file};
  } catch { return null; }
}

const code = pick();
global.__LZ_CODE = code || {root: __dirname, version: bundled, bundled, file: null};
try { require(path.join(global.__LZ_CODE.root, 'main.js')); }
catch (e) {
  if (!code) throw e;
  // El código descargado no cargó: se marca como dañado y se abre el del instalador.
  try { const cur = JSON.parse(fs.readFileSync(code.file, 'utf8')); cur.bad = true; cur.error = String(e?.stack || e).slice(0, 2000); fs.writeFileSync(code.file, JSON.stringify(cur)); } catch {}
  global.__LZ_CODE = {root: __dirname, version: bundled, bundled, file: null};
  require('./main.js');
}
