// Copia el conector K40 (Python) dentro de la app: LZ Nest lo prepara y lo abre solo (un clic en Conectar).
import {copyFileSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const here = dirname(fileURLToPath(import.meta.url)), src = join(here, '..', '..', 'connectors', 'k40'), out = join(here, '..', 'renderer', 'connector');
mkdirSync(out, {recursive: true});
const FILES = ['bridge.py', 'operations.py', 'registration.py', 'background.pyw', 'requirements.txt'];
for (const f of FILES) copyFileSync(join(src, f), join(out, f));
const version = /BRIDGE_VERSION = '([^']+)'/.exec(readFileSync(join(src, 'bridge.py'), 'utf8'))[1];
writeFileSync(join(out, 'version.json'), JSON.stringify({version, files: FILES}) + '\n');
console.log('conector', version, 'copiado a renderer/connector/');
// Conector de la fibra (EZCAD2 / LMC): mismo esquema, carpeta propia. Solo lo usa la ventana «Fibra».
{
  const fsrc = join(here, '..', '..', 'connectors', 'fiber'), fout = join(here, '..', 'renderer', 'fiber-connector');
  mkdirSync(fout, {recursive: true});
  const FF = ['fiber_bridge.py', 'background_fiber.pyw', 'requirements.txt'];
  for (const f of FF) copyFileSync(join(fsrc, f), join(fout, f));
  const fv = /BRIDGE_VERSION = '([^']+)'/.exec(readFileSync(join(fsrc, 'fiber_bridge.py'), 'utf8'))[1];
  writeFileSync(join(fout, 'version.json'), JSON.stringify({version: fv, files: FF}) + '\n');
  console.log('conector de fibra', fv, 'copiado a renderer/fiber-connector/');
}
