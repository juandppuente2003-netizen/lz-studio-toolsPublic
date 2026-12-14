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

## Comandos

```
npm install
npm test            # motor de acomodo, piezas y trabajo para el conector
npm run dev         # interfaz en el navegador (http://127.0.0.1:5177) con el conector en simulación
npm start           # app Electron
npm run dist        # dist/win-unpacked + dist/LZ-Nest-<versión>-instalador.exe (makensis, sin Wine)
```
