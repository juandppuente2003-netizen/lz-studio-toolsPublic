// Prepara el canal de actualizaciones: latest.json + instalador partido en trozos de 45 MB.
// Uso: node scripts/publish-update.mjs <carpeta-destino> "notas"
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync, existsSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const {version} = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const out = process.argv[2], notes = process.argv[3] || '';
if (!out) throw Error('Falta la carpeta destino.');
mkdirSync(out, {recursive: true});
// Instalador completo (solo si se construyó para esta versión; si no, se deja el anterior publicado).
const exePath = join(root, 'dist', `LZ-Nest-${version}-instalador.exe`), published = new Date().toISOString(), parts = [];
let info = null;
if (process.argv.includes('--code-only') || !existsSync(exePath)) console.log('Sin instalador nuevo: solo se publica la actualización de código.');
else {
  for (const f of readdirSync(out)) if (/^LZ-Nest-.*\.part\d+$/.test(f)) rmSync(join(out, f));
  const exe = readFileSync(exePath), CHUNK = 45 * 1024 * 1024;
  for (let i = 0, k = 1; i < exe.length; i += CHUNK, k++) {
    const name = `LZ-Nest-${version}-instalador.exe.part${k}`, buf = exe.subarray(i, i + CHUNK);
    writeFileSync(join(out, name), buf);
    parts.push({name, size: buf.length, sha256: createHash('sha256').update(buf).digest('hex')});
  }
  info = {app: 'lz-nest', version, size: exe.length, sha256: createHash('sha256').update(exe).digest('hex'), parts, notes, published};
  writeFileSync(join(out, 'latest.json'), JSON.stringify(info, null, 2) + '\n');
}
// Actualización sin instalador: el código de la app (interfaz + proceso principal), archivo por archivo.
// La app reutiliza los que no cambiaron y baja solo los nuevos. Solo sirve para la misma versión de Electron.
const electron = JSON.parse(readFileSync(join(root, 'node_modules', 'electron', 'package.json'), 'utf8')).version;
const codeFiles = {}, list = ['main.js', 'preload.js', 'package.json', 'build/icon.png'];
// Nunca se publican cachés ni basura local (__pycache__, .pyc, .DS_Store, Thumbs.db).
const junk = (n) => n === '__pycache__' || n === '.DS_Store' || n === 'Thumbs.db' || /\.pyc$/i.test(n);
const walk = (rel) => { for (const e of readdirSync(join(root, rel), {withFileTypes: true})) { if (junk(e.name)) continue; const r = rel + '/' + e.name; if (e.isDirectory()) walk(r); else list.push(r); } };
walk('renderer');
rmSync(join(out, 'code'), {recursive: true, force: true});
for (const rel of list) {
  const buf = readFileSync(join(root, rel)), dest = join(out, 'code', version, rel);
  mkdirSync(dirname(dest), {recursive: true}); writeFileSync(dest, buf);
  codeFiles[rel] = {sha256: createHash('sha256').update(buf).digest('hex'), size: buf.length};
}
writeFileSync(join(out, 'code.json'), JSON.stringify({app: 'lz-nest', version, electron, files: codeFiles, notes, published}, null, 1) + '\n');
// Novedades para la página de descarga (la lee nest.html; no hace falta tocar el HTML en cada versión).
try {
  const {CHANGELOG} = await import(new URL('../renderer/changelog.js', import.meta.url));
  writeFileSync(join(out, 'news.json'), JSON.stringify({version, published, items: CHANGELOG.slice(0, 8).map(([v, title, items]) => ({version: v, title, items}))}, null, 1) + '\n');
} catch (e) { console.log('Sin news.json:', e.message); }
writeFileSync(join(out, 'vercel.json'), JSON.stringify({git: {deploymentEnabled: false}}, null, 2) + '\n');
writeFileSync(join(out, 'README.md'), `# Actualizaciones de LZ Nest\n\nCanal que lee la app de escritorio. Versión publicada: ${version}.\n`);
console.log(JSON.stringify({version, parts: parts.length, sha256: info?.sha256 || null, codeFiles: Object.keys(codeFiles).length, electron}));
