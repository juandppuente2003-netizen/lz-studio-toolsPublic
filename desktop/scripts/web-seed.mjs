// Prepara la copia de las herramientas de la web (rama main) que va dentro del instalador.
// Uso: node scripts/web-seed.mjs   → desktop/web-seed (+ .lz-index.json con el SHA de git de cada archivo)
import {execFileSync} from 'node:child_process';
import {mkdirSync, rmSync, writeFileSync, renameSync, existsSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const desk = join(dirname(fileURLToPath(import.meta.url)), '..'), repo = join(desk, '..');
const git = (...a) => execFileSync('git', a, {cwd: repo, maxBuffer: 1 << 30});
try { git('fetch', '-q', 'origin', 'main'); } catch { console.warn('Sin conexión a GitHub: se usa la última origin/main conocida.'); }
const commit = git('rev-parse', 'origin/main').toString().trim();
const out = join(desk, 'web-seed'), tmp = join(desk, 'web-seed.tmp');
rmSync(tmp, {recursive: true, force: true}); mkdirSync(tmp, {recursive: true});
const tar = git('archive', '--format=tar', commit, 'web');
execFileSync('tar', ['-x', '-C', tmp], {input: tar, maxBuffer: 1 << 30});
const files = {};
for (const line of git('ls-tree', '-r', commit, 'web').toString().split('\n')) {
  const m = line.match(/^\d+ blob ([0-9a-f]{40})\tweb\/(.+)$/); if (m) files[m[2]] = m[1];
}
writeFileSync(join(tmp, 'web', '.lz-index.json'), JSON.stringify({commit, files, built: new Date().toISOString()}));
rmSync(out, {recursive: true, force: true}); renameSync(join(tmp, 'web'), out); rmSync(tmp, {recursive: true, force: true});
console.log(JSON.stringify({commit, files: Object.keys(files).length, ok: existsSync(join(out, 'box', 'index.html'))}));
