# Firma de código de Windows (Authenticode)

**Estado: PENDIENTE.** No hay certificado de firma de código. La integración está lista para cuando exista.

## Qué hace
`npm run dist` arma la app, firma `LZ Nest.exe`, arma el instalador con makensis y firma el instalador
(`scripts/sign-windows.mjs app` e `installer`). Sin certificado no firma, lo anota en `dist/firma-*.json` y sigue.

## Credenciales (nunca en el repositorio)
Variables de entorno protegidas (secretos del equipo de compilación o de CI):
- `WIN_CERT_PFX`: ruta al `.pfx`, o `WIN_CERT_PFX_BASE64` con su contenido en base64 (se escribe en un temporal con
  permisos 600 y se borra al terminar).
- `WIN_CERT_PASSWORD`: contraseña del `.pfx`.
- `WIN_TIMESTAMP_URL` (opcional): servidor de sello de tiempo; por defecto `http://timestamp.digicert.com`.

Herramienta: `signtool.exe` (Windows SDK) en Windows u `osslsigncode` en Linux. Se usa SHA-256 y sello de tiempo, y se
verifica la firma después de firmar.

Recomendado: certificado de firma de código OV o EV a nombre de LZ Studio. Con EV, SmartScreen confía desde el primer día;
con OV la reputación se gana con descargas.

## Cómo comprobar el editor (usuario)
1. Clic derecho en el instalador › **Propiedades** › pestaña **Firmas digitales**: debe aparecer el nombre del editor
   (LZ Studio) y «Esta firma digital es correcta».
2. PowerShell: `Get-AuthenticodeSignature .\LZ-Nest-<versión>-instalador.exe` → `Status: Valid` y el firmante.
3. Mientras no haya firma, la pestaña no existe: compara el SHA-256 con el que muestra la página de descarga
   (`Get-FileHash ... -Algorithm SHA256`). No ejecutes un instalador cuyo SHA-256 no coincida.
