// Arma el instalador de Windows con makensis (no necesita Wine).
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const {version} = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const out = join(root, 'dist', `LZ-Nest-${version}-instalador.exe`);
execFileSync('makensis', ['-V2', `-DVERSION=${version}`, `-DSRC=${join(root, 'dist', 'win-unpacked')}`, `-DICON=${join(root, 'build', 'icon.ico')}`, `-DOUTFILE=${out}`, join(root, 'scripts', 'installer.nsi')], {stdio: 'inherit'});
console.log('Instalador:', out);
