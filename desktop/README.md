# LZ Nest (Windows)

App de escritorio para acomodar piezas (nesting) y mandarlas a la K40 con el conector LZ ya instalado.

- **Acomodo por forma real** (`renderer/nest-core.js`): rasterizado conservador, separación garantizada
  (probada contra la geometría exacta en `test/stress.mjs`), piezas dentro de huecos, giros de 180/90/45/15/5°,
  algoritmo genético en varios hilos con vista en vivo, parada temprana y varias hojas.
- **Piezas** (`renderer/parts.js`): cada contorno rojo exterior con sus huecos y grabados es una pieza; las islas de un hueco son piezas aparte.
- **Máquina** (`renderer/machine.js`, `main.js`): usa el conector instalado en `127.0.0.1:17840` con su código
  de `%LOCALAPPDATA%\LZStudioTools\K40\pairing.json`. No cambia el conector. Nada se mueve sin un clic y el corte pide confirmación.
- **Rotativo** (Máquina): factor de escala Y con línea de prueba de 50 mm y cálculo del factor, diámetro → circunferencia y hoja; sin Home (origen = posición actual).
- **Pasadas intercaladas** (`renderer/job-extra.js`): en grabado de imagen con 2+ pasadas, cada pasada se corre una fracción del paso en Y para rellenar entre líneas en vez de remarcar las mismas. Opción de barrido en un solo sentido.
- Importación y trabajos: los mismos módulos de la web (`web/box/svg-import.js`, `job-ops.js`, `cut-optimizer.js`), copiados por `npm run sync`.

## Herramientas (1.6)

- Manijas en la selección para agrandar/reducir desde las orillas (esquinas proporcional, Shift libre; lados un eje) y vista previa animada del trabajo (`preview.js`).
- Producción (`production.js`): materiales con velocidades por color, costo (material usado + máquina por hora), probeta de potencia/velocidad (≤ 11 celdas, etiquetas de 7 segmentos), cola de hojas, historial con tiempo real, contador del tubo y mantenimiento.
- Orden inteligente de corte (`job-extra.js` smartOrder): pieza por pieza, de adentro hacia afuera, por cercanía.
- Diseño (`design.js`): texto con fuentes instaladas (opentype.js), formas, trazar imagen (marching squares + Douglas–Peucker), offset (clipper-lib), matriz, agrupar/desagrupar, paleta de colores para pasar piezas a grabado/marcado/corte.
- Cámara (`camera.js`): webcam con homografía de 4 puntos dibujada bajo la cama.
- Pedidos y cotizador (userData/pedidos), paro con Esc dos veces, escala de SVG sin unidades (72/90/96/personalizado), los diseños no salen de la cama.

## Comandos

```
npm install
npm test            # motor de acomodo, piezas y trabajo para el conector
npm run dev         # interfaz en el navegador (http://127.0.0.1:5177) con el conector en simulación
npm start           # app Electron
npm run dist        # dist/win-unpacked + dist/LZ-Nest-<versión>-instalador.exe (makensis, sin Wine)
```

## Apartados de la web (sin internet)

La carpeta `web/` de la rama `main` (lo mismo que publica lzstudiotools.com) se copia a
`%APPDATA%/LZ Nest/web` y se sirve como `lzweb://site/` dentro de la app. Al abrir y cada 30 min se consulta
el último commit de main; si cambió, se bajan solo los archivos nuevos o cambiados (comprobados con su SHA de git)
y se reemplazan de golpe. La primera vez necesita internet (~430 MB). Sin cuenta en la app: `account/account-nav.js`
se sustituye por un módulo vacío y `/api/*` responde 503. En Box se inyecta «Mandar al corte»: exporta las hojas en SVG
y las abre en el Acomodo con la K40 de la app.

## Actualizaciones automáticas

La app revisa al abrir y cada 6 h la rama `nest-updates` (latest.json + instalador partido en trozos de 45 MB,
porque GitHub no acepta archivos de más de 100 MB). Descarga, comprueba el SHA-256 y se instala en silencio
(`/S`) al pulsar «Actualizar» o al cerrar la app, nunca con la máquina trabajando. Para publicar:

1. Subir `version` en package.json y `npm run dist`.
2. `node scripts/publish-update.mjs <copia de la rama nest-updates> "notas"`, commit y push de esa rama.
