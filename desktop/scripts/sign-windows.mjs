// Firma de código de Windows (Authenticode). Lista para usarse cuando exista un certificado.
// Las credenciales NUNCA van en el repositorio: se leen de variables de entorno protegidas.
//   WIN_CERT_PFX       ruta al certificado .pfx (o WIN_CERT_PFX_BASE64 con el contenido en base64)
//   WIN_CERT_PASSWORD  contraseña del .pfx
//   WIN_TIMESTAMP_URL  servidor de sello de tiempo (opcional; por defecto el de DigiCert)
// Uso: node scripts/sign-windows.mjs app | installer
// Sin certificado: no firma, lo dice y termina sin error (la firma queda PENDIENTE).
import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync, writeFileSync, renameSync, rmSync, mkdtempSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const {version} = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const what = process.argv[2] || 'app';
const target = what === 'installer' ? join(root, 'dist', process.env.LZ_INSTALLER_NAME || `LZ-Nest-${version}-instalador.exe`) : join(root, 'dist', 'win-unpacked', 'LZ Nest.exe');
const status = (state, detail) => { writeFileSync(join(root, 'dist', `firma-${what}.json`), JSON.stringify({file: target, state, detail, at: new Date().toISOString()}, null, 2)); console.log(`Firma (${what}): ${state}${detail ? ' · ' + detail : ''}`); };
if (!existsSync(target)) { status('omitida', 'no existe ' + target); process.exit(0); }
let pfx = process.env.WIN_CERT_PFX, tmp = null;
if (!pfx && process.env.WIN_CERT_PFX_BASE64) { tmp = mkdtempSync(join(tmpdir(), 'lzcert-')); pfx = join(tmp, 'cert.pfx'); writeFileSync(pfx, Buffer.from(process.env.WIN_CERT_PFX_BASE64, 'base64'), {mode: 0o600}); }
const pass = process.env.WIN_CERT_PASSWORD, ts = process.env.WIN_TIMESTAMP_URL || 'http://timestamp.digicert.com';
if (!pfx || !existsSync(pfx) || !pass) { status('PENDIENTE', 'no hay certificado de firma de código configurado (WIN_CERT_PFX / WIN_CERT_PASSWORD)'); process.exit(0); }
const has = (cmd) => { try { execFileSync(process.platform === 'win32' ? 'where' : 'which', [cmd], {stdio: 'ignore'}); return true; } catch { return false; } };
try {
  if (process.platform === 'win32' && has('signtool')) {
    execFileSync('signtool', ['sign', '/f', pfx, '/p', pass, '/fd', 'sha256', '/tr', ts, '/td', 'sha256', '/d', 'LZ Nest', target], {stdio: 'inherit'});
    execFileSync('signtool', ['verify', '/pa', target], {stdio: 'inherit'});
  } else if (has('osslsigncode')) {
    const out = target + '.signed';
    execFileSync('osslsigncode', ['sign', '-pkcs12', pfx, '-pass', pass, '-n', 'LZ Nest', '-i', 'https://www.lzstudiotools.com/nest.html', '-h', 'sha256', '-ts', ts, '-in', target, '-out', out], {stdio: 'inherit'});
    renameSync(out, target);
    execFileSync('osslsigncode', ['verify', '-in', target], {stdio: 'inherit'});
  } else { status('PENDIENTE', 'hay certificado pero falta la herramienta (signtool.exe en Windows u osslsigncode en Linux)'); process.exit(0); }
  status('firmado', 'verificado');
} catch (e) { status('ERROR', e.message); process.exitCode = 1; }
finally { if (tmp) rmSync(tmp, {recursive: true, force: true}); }
