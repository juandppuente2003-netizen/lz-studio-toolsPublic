// Prepara el canal de actualizaciones: latest.json + instalador partido en trozos de 45 MB.
// Uso: node scripts/publish-update.mjs <carpeta-destino> "notas"
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const {version} = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const out = process.argv[2], notes = process.argv[3] || '';
if (!out) throw Error('Falta la carpeta destino.');
mkdirSync(out, {recursive: true});
for (const f of readdirSync(out)) if (/^LZ-Nest-.*\.part\d+$/.test(f)) rmSync(join(out, f));
const exe = readFileSync(join(root, 'dist', `LZ-Nest-${version}-instalador.exe`)), CHUNK = 45 * 1024 * 1024, parts = [];
for (let i = 0, k = 1; i < exe.length; i += CHUNK, k++) {
  const name = `LZ-Nest-${version}-instalador.exe.part${k}`, buf = exe.subarray(i, i + CHUNK);
  writeFileSync(join(out, name), buf);
  parts.push({name, size: buf.length, sha256: createHash('sha256').update(buf).digest('hex')});
}
const info = {app: 'lz-nest', version, size: exe.length, sha256: createHash('sha256').update(exe).digest('hex'), parts, notes, published: new Date().toISOString()};
writeFileSync(join(out, 'latest.json'), JSON.stringify(info, null, 2) + '\n');
writeFileSync(join(out, 'vercel.json'), JSON.stringify({git: {deploymentEnabled: false}}, null, 2) + '\n');
writeFileSync(join(out, 'README.md'), `# Actualizaciones de LZ Nest\n\nCanal que lee la app de escritorio. Versión publicada: ${version}.\n`);
console.log(JSON.stringify({version, parts: parts.length, sha256: info.sha256}));
