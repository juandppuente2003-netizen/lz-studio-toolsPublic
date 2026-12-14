// Copia los módulos compartidos con la web (misma lógica de importación y de trabajos K40).
import {copyFileSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..'), src = join(root, '..', 'web', 'box'), dst = join(root, 'renderer', 'lib');
mkdirSync(dst, {recursive: true});
for (const f of ['svg-import.js', 'job-ops.js', 'cut-optimizer.js']) {
  // Las rutas «?v=» de la web no hacen falta en la app.
  writeFileSync(join(dst, f), readFileSync(join(src, f), 'utf8').replace(/(from '\.\/[a-z0-9-]+\.js)\?v=[0-9.]+'/g, "$1'"));
}
// Bibliotecas de terceros (fuentes y desplazamiento de contornos), copiadas de node_modules.
const vend = join(root, 'renderer', 'vendor'); mkdirSync(vend, {recursive: true});
for (const [from, to] of [['opentype.js/dist/opentype.module.js', 'opentype.module.js'], ['clipper-lib/clipper.js', 'clipper.js']]) copyFileSync(join(root, 'node_modules', from), join(vend, to));
console.log('lib sincronizada');
